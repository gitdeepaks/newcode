import { zValidator } from "@hono/zod-validator";
import {
  MessageRole,
  type Prisma,
  prisma,
  SessionEventKind,
  toJsonPayload,
  withStorableText,
} from "@newcode/db";
import {
  consumeStream,
  createUIMessageStreamResponse,
  generateId,
  InvalidToolInputError,
  NoSuchToolError,
  safeValidateUIMessages,
} from "ai";
import { Hono } from "hono";
import {
  AGENT_HEADER,
  affordableReplyTokens,
  agentModel,
  agentSchema,
  availableCodingModelIdSchema,
  BEHIND_HEADER,
  baseModeOf,
  contextTokenBudget,
  creditsForCall,
  exactCredits,
  getCodingModel,
  isEmptyMessage,
  listedSubagentsSchema,
  messageDataSchemas,
  messageMetadataSchema,
  modeSchema,
  NO_USAGE,
  parseChatError,
  projectContextSchema,
  shouldCompact,
  storedCodingTools,
  type TokenUsage,
  tokenUsageSchema,
  toStoredReply,
  withoutEmptyMessages,
} from "newcode-ai";
import {
  billableContextTokens,
  buildModelContext,
  COMPACTION_REPLY_TOKENS,
  type CodingAgentUIMessage,
  compactedHistory,
  compactionModel,
  createCodingAgent,
  estimateContextTokens,
  generateRecommendedNextPrompt,
  SUGGESTION_REPLY_TOKENS,
  suggestionModel,
  toChatError,
} from "newcode-ai/server";
import { z } from "zod";
import {
  admitChildRequest,
  admitSideCall,
  admitTurn,
  chargeTurn,
  createSessionTally,
  recordChildUsage,
  recordReplyUsage,
  recordSideUsage,
} from "../lib/billing";
import {
  chatErrorStatus,
  isTurnOver,
  openChatStream,
} from "../lib/chat-stream";
import {
  childOf,
  childRequestsLeft,
  isUnknownSubagent,
} from "../lib/child-session";
import {
  compactionFailedRecently,
  compactStoredSession,
  loadSessionHistory,
} from "../lib/compaction";
import {
  forgetRefusedMessage,
  hasOtherMessages,
  liveSession,
  ownSession,
  writeIfLive,
} from "../lib/live-session";
import { toDbMode } from "../lib/mode-mapping";
import { reportedContextTokens } from "../lib/stored-compaction";
import { createUsageMeter } from "../lib/usage-meter";
import type { AuthVariables } from "../middleware/auth";

const chatParamSchema = z.object({ sessionId: z.string().min(1) });
const chatRequestSchema = z.object({
  messages: z.array(z.unknown()).min(1),
  mode: modeSchema,
  modelId: availableCodingModelIdSchema,
  // CLIs from before Day 3 send none.
  projectContext: projectContextSchema.nullable().default(null),
  /** Whether the CLI runs the project's checks when the model stops. */
  runsChecks: z.boolean().default(false),
  /** Whether the CLI can run subagents. Without it the model has no `task`. */
  runsSubagents: z.boolean().default(false),
  /** An agent from a file, instead of the mode. `modelId` stays the user's. */
  agent: agentSchema.nullable().default(null),
  /** Subagents from files that the model may start, if it has `task`. */
  subagents: listedSubagentsSchema.default([]),
});
const placeholderRequestSchema = z.object({
  messages: z.array(z.unknown()).min(1),
  mode: modeSchema,
  modelId: availableCodingModelIdSchema,
});
const compactRequestSchema = placeholderRequestSchema;

/** Below this, the summary `/compact` writes could outweigh what it saves. */
const MIN_MANUAL_COMPACTION_TOKENS = 2_000;

export const chatRoutes = new Hono<AuthVariables>()
  .post(
    "/:sessionId",
    zValidator("param", chatParamSchema),
    zValidator("json", chatRequestSchema),
    async (c) => {
      const { sessionId } = c.req.valid("param");
      const { messages, projectContext, runsChecks, runsSubagents, ...asked } =
        withStorableText(c.req.valid("json"));
      const userId = c.get("userId");

      const session = await prisma.session.findFirst({
        where: liveSession(sessionId, userId),
        include: { parent: true },
      });
      if (!session) {
        return c.json({ error: "Session not found" }, 404);
      }
      if (isUnknownSubagent(session)) {
        return c.json(
          {
            error: "Refused",
            message: `This is the session of an unknown subagent, "${session.agent}", so it can only be read.`,
          },
          409,
        );
      }
      // What a subagent is was settled when its session was created, so what
      // the request says about it doesn't count.
      const child = childOf(session);
      const agent = child === null ? asked.agent : null;
      const { mode, modelId } =
        child === null
          ? {
              // Worked out here, so a request can't name one that says less.
              mode:
                agent === null
                  ? asked.mode
                  : baseModeOf(agent.definition.tools),
              modelId:
                agent === null
                  ? asked.modelId
                  : agentModel(agent, asked.modelId).modelId,
            }
          : { mode: child.traits.mode, modelId: child.modelId };
      /** What of files goes into the prompt and the tools. */
      const fromFiles = {
        agent: child === null ? agent : child.traits.custom,
        subagents: child === null && runsSubagents ? asked.subagents : [],
      };
      const agentName = agent === null ? null : agent.definition.name;
      const model = getCodingModel(modelId);
      const missingApiKey = getMissingProviderApiKey(model.provider);

      if (missingApiKey) {
        await prisma.sessionEvent.create({
          data: {
            kind: SessionEventKind.config_error,
            payload: {
              reason: `${missingApiKey} missing`,
              provider: model.provider,
            },
          },
        });
        return c.text(
          `${missingApiKey} is not set. Set ${missingApiKey} and retry this completion.`,
          500,
        );
      }

      const validation = await validateHistory(messages);
      if (!validation.success) {
        await prisma.sessionEvent.create({
          data: {
            sessionId: session.id,
            kind: SessionEventKind.validation_error,
            payload: { message: validation.error.message },
          },
        });
        return c.json(
          { error: "Invalid messages", message: validation.error.message },
          400,
        );
      }

      // The turn is everything since the last user message, whose id names
      // it: this request may start it or bring the results of a tool call.
      const userMessage = validation.data.findLast(
        (message) => message.role === "user",
      );
      if (userMessage === undefined) {
        return c.json(
          { error: "Invalid messages", message: "No user message" },
          400,
        );
      }
      const turnId = userMessage.id;
      const requestsLeft =
        child === null
          ? null
          : await childRequestsLeft(session.id, child.traits);
      if (requestsLeft !== null && requestsLeft <= 0) {
        return c.json(
          { error: "Refused", message: "This subagent has no requests left." },
          409,
        );
      }
      const isLastRequest = requestsLeft === 1;
      /** The session and turn that pay: for a subagent, its parent's. */
      const paidBy =
        child === null
          ? { sessionId: session.id, turnId }
          : { sessionId: child.parent.id, turnId: child.turnId };
      const history = await loadSessionHistory(session.id, validation.data, {
        id: turnId,
        mode,
        agent: agentName,
      });
      let { compaction } = history;
      const reportedTokens = reportedContextTokens(validation.data, compaction);
      const contextTokens = estimateContextTokens(
        compactedHistory(history.messages, compaction),
        reportedTokens,
      );
      const call = {
        model,
        contextTokens: billableContextTokens(
          { contextTokens, reportedTokens, projectContext, ...fromFiles },
          model,
        ),
      };
      const admission =
        child === null
          ? await admitTurn(session, turnId, {
              ...call,
              // The model had stopped; a failed check sends it on.
              isFixRound:
                validation.data.at(-1)?.parts.at(-1)?.type === "data-checks",
            })
          : await admitChildRequest(child.parent, call);
      if (!admission.ok) {
        const { refusal } = admission;
        return c.json(refusal, chatErrorStatus(refusal));
      }
      let { spendableCredits } = admission;

      // Persist only the user message — the rest is prior history already
      // written on previous turns. Upsert keyed by UIMessage.id so a client
      // retry stays idempotent.
      const stored = await writeIfLive(session.id, async (db) => {
        // The parent's brief is the only prompt a subagent takes.
        if (
          child !== null &&
          !(await isOnlyPrompt(db, session.id, validation.data))
        ) {
          return null;
        }
        return db.message.upsert({
          where: { id: turnId },
          create: {
            id: turnId,
            sessionId: session.id,
            role: MessageRole.user,
            mode: toDbMode(mode),
            payload: toJsonPayload(userMessage),
          },
          update: {},
          select: { sessionId: true, createdAt: true },
        });
      });
      if (stored === null) {
        return c.json({ error: "Session not found" }, 404);
      }
      const storedMessage = stored.value;
      if (storedMessage === null) {
        return c.json(
          { error: "Refused", message: "A subagent takes one prompt." },
          409,
        );
      }
      if (storedMessage.sessionId !== session.id) {
        return c.json(
          {
            error: "Invalid messages",
            message: "The user message belongs to another session",
          },
          400,
        );
      }

      const isBehind =
        child === null &&
        validation.data.at(-1)?.id === turnId &&
        (await hasOtherMessages(session.id, validation.data));

      await prisma.sessionEvent.create({
        data: {
          sessionId: session.id,
          kind: SessionEventKind.stream_start,
          payload: {},
        },
      });

      const abortSignal = c.req.raw.signal;
      if (
        shouldCompact({ contextTokens }, model) &&
        !(await compactionFailedRecently(session.id))
      ) {
        const compacted = await compactStoredSession({
          session,
          history,
          model,
          mode: toDbMode(mode),
          paidBy: child === null ? null : paidBy,
          abortSignal,
        });
        // If it failed, carry on: buildModelContext prunes what doesn't fit.
        if (compacted.ok) {
          ({ compaction } = compacted);
        }
        if (compacted.ok || compacted.reason === "failed") {
          spendableCredits -= exactCredits(
            compacted.cost === null ? [] : [compacted.cost],
          );
        }
      }

      const seenTokens = reportedContextTokens(validation.data, compaction);
      const sentTokens = estimateContextTokens(
        compactedHistory(history.messages, compaction),
        seenTokens,
      );
      const billedTokens = billableContextTokens(
        {
          contextTokens: sentTokens,
          reportedTokens: seenTokens,
          projectContext,
          ...fromFiles,
        },
        model,
      );
      const maxReplyTokens =
        child === null
          ? model.limits.maxOutputTokens
          : child.traits.maxReplyTokens;
      const spendLimit = {
        // Several subagents can spend the same credits at once, so each
        // request of one is held to the cost of a single whole reply.
        credits:
          child === null
            ? spendableCredits
            : Math.min(
                spendableCredits,
                creditsForCall({
                  model,
                  contextTokens: billedTokens,
                  replyTokens: maxReplyTokens,
                }),
              ),
        contextTokens: billedTokens,
      };
      const usageMeter = createUsageMeter({
        model,
        previousUsage: await storedUsage(session.id, validation.data.at(-1)),
        sessionCredits: await createSessionTally(
          paidBy.sessionId,
          paidBy.turnId,
        ),
        limitedBy:
          affordableReplyTokens({ model, ...spendLimit }) < maxReplyTokens
            ? admission.limitedBy
            : null,
        compactionId: compaction === null ? null : compaction.id,
        context: {
          tokens: Math.min(sentTokens, contextTokenBudget(model)),
          seenTokens: seenTokens === null ? 0 : seenTokens,
        },
      });

      const codingAgent = createCodingAgent(mode, modelId, {
        agent,
        projectContext,
        spendLimit,
        runsChecks,
        runsSubagents,
        subagents: fromFiles.subagents,
        subagent: child === null ? null : { agent: child.agent, isLastRequest },
      });
      const result = await codingAgent.stream({
        prompt: buildModelContext({
          messages: history.messages,
          model,
          compaction,
        }),
        abortSignal,
      });

      // The error text is a ChatError as JSON, which the CLI parses.
      const toErrorText = (error: unknown): string => {
        // A mistake in a tool call: the model reads it, and goes on.
        if (
          NoSuchToolError.isInstance(error) ||
          InvalidToolInputError.isInstance(error)
        ) {
          return error.message;
        }
        const chatError = toChatError(error);
        // onError must return a string synchronously; fire-and-forget the log.
        prisma.sessionEvent
          .create({
            data: {
              sessionId: session.id,
              kind: SessionEventKind.stream_error,
              payload: { message: chatError.message, kind: chatError.kind },
            },
          })
          .catch(() => {});
        return JSON.stringify(chatError);
      };

      const stream = result.toUIMessageStream<CodingAgentUIMessage>({
        originalMessages: validation.data,
        sendReasoning: true,
        generateMessageId: generateId,
        // After each model call, so a turn stopped midway keeps the count
        // of the calls that finished. The labels go along, so the CLI keeps
        // no record of its own of who wrote a reply, or how long it took.
        messageMetadata: ({ part }) => {
          const metadata = usageMeter.track(part);
          return metadata === undefined
            ? undefined
            : {
                ...metadata,
                mode,
                modelId,
                ...(agentName === null ? {} : { agent: agentName }),
                ...(isLastRequest ? { isLastRequest } : {}),
                durationMs: Math.max(
                  0,
                  Date.now() - storedMessage.createdAt.getTime(),
                ),
              };
        },
        onFinish: async ({ responseMessage, isAborted, finishReason }) => {
          // Preserve the original UI messages for id reuse on automatic tool
          // roundtrips; buildModelContext trims only what the model sees.
          // A turn aborted before its first chunk has no parts; storing it
          // would make the session's history fail validation on reload.
          // Not into a session deleted meanwhile, whose usage still counts.
          if (!isEmptyMessage(responseMessage)) {
            const payload = toJsonPayload(toStoredReply(responseMessage));
            await writeIfLive(session.id, (db) =>
              db.message.upsert({
                where: { id: responseMessage.id },
                create: {
                  id: responseMessage.id,
                  sessionId: session.id,
                  role: MessageRole.assistant,
                  mode: toDbMode(mode),
                  model: modelId,
                  payload,
                  usage: usageMeter.messageUsage(),
                },
                update: {
                  model: modelId,
                  payload,
                  usage: usageMeter.messageUsage(),
                },
              }),
            );
          }
          const interrupted = isAborted ? usageMeter.interruptedUsage() : null;
          const calls = [
            { usage: usageMeter.requestUsage(), estimated: false },
            ...(interrupted === null
              ? []
              : [{ usage: interrupted, estimated: true }]),
          ];
          if (child === null) {
            await recordReplyUsage(
              { id: turnId, sessionId: session.id, mode: toDbMode(mode) },
              modelId,
              calls,
            );
          } else {
            await prisma.$transaction((db) =>
              recordChildUsage(
                db,
                { sessionId: session.id, parentTurnId: child.turnId },
                "reply",
                modelId,
                calls,
              ),
            );
          }
          await prisma.sessionEvent.create({
            data: {
              sessionId: session.id,
              kind: isAborted
                ? SessionEventKind.aborted
                : SessionEventKind.stream_finish,
              payload: { finishReason: finishReason ?? null },
            },
          });

          // A subagent's end isn't the turn's: the parent goes on.
          if (
            child === null &&
            isTurnOver({ responseMessage, isAborted, finishReason })
          ) {
            await chargeTurn(turnId);
          }
        },
        onError: toErrorText,
      });

      // A failure before the first content chunk gets a typed JSON reply
      // with a real status; later failures stay in the stream.
      const opened = await openChatStream(stream, toErrorText);
      if (!opened.ok) {
        // The CLI takes the message out of its chat and gives the text back.
        // Kept here, it would be in the next request once the session is
        // opened again.
        if (child === null && validation.data.at(-1)?.id === turnId) {
          await forgetRefusedMessage(session.id, turnId);
        }
        const chatError = parseChatError(opened.errorText) ?? {
          kind: "unknown",
          message: opened.errorText,
        };
        return c.json(chatError, chatErrorStatus(chatError));
      }

      return createUIMessageStreamResponse({
        stream: opened.stream,
        headers: {
          "Cache-Control": "no-cache",
          ...(agentName === null ? {} : { [AGENT_HEADER]: agentName }),
          ...(isBehind ? { [BEHIND_HEADER]: "1" } : {}),
        },
        consumeSseStream: consumeStream,
      });
    },
  )
  .post(
    "/:sessionId/placeholder",
    zValidator("param", chatParamSchema),
    zValidator("json", placeholderRequestSchema),
    async (c) => {
      const { sessionId } = c.req.valid("param");
      const { messages } = withStorableText(c.req.valid("json"));
      const userId = c.get("userId");

      const session = await prisma.session.findFirst({
        where: ownSession(sessionId, userId),
      });
      if (!session) {
        return c.json({ error: "Session not found" }, 404);
      }

      const validation = await validateHistory(messages);
      if (!validation.success) {
        return c.json(
          { error: "Invalid messages", message: validation.error.message },
          400,
        );
      }

      const history = await loadSessionHistory(session.id, validation.data);
      const sentMessages = compactedHistory(
        history.messages,
        history.compaction,
      );
      const admission = await admitSideCall(session, {
        model: suggestionModel,
        contextTokens: billableContextTokens(
          {
            contextTokens: estimateContextTokens(sentMessages, null),
            reportedTokens: null,
          },
          suggestionModel,
        ),
        replyTokens: SUGGESTION_REPLY_TOKENS,
      });
      if (!admission.ok) {
        const { refusal } = admission;
        return c.json(refusal, chatErrorStatus(refusal));
      }

      try {
        const { prompt, usage } = await generateRecommendedNextPrompt({
          messages: sentMessages,
          abortSignal: c.req.raw.signal,
        });
        await prisma.$transaction((db) =>
          recordSideUsage(db, session.id, "suggestion", {
            modelId: suggestionModel.id,
            usage,
          }),
        );

        return c.json({ placeholder: prompt });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await prisma.sessionEvent.create({
          data: {
            sessionId: session.id,
            kind: SessionEventKind.stream_error,
            payload: { message, source: "placeholder" },
          },
        });
        return c.json({ placeholder: "" });
      }
    },
  )
  .post(
    "/:sessionId/compact",
    zValidator("param", chatParamSchema),
    zValidator("json", compactRequestSchema),
    async (c) => {
      const { sessionId } = c.req.valid("param");
      const { messages, mode, modelId } = withStorableText(c.req.valid("json"));
      const userId = c.get("userId");

      const session = await prisma.session.findFirst({
        where: ownSession(sessionId, userId),
      });
      if (!session) {
        return c.json({ error: "Session not found" }, 404);
      }
      const validation = await validateHistory(messages);
      if (!validation.success) {
        return c.json(
          { error: "Invalid messages", message: validation.error.message },
          400,
        );
      }

      const model = getCodingModel(modelId);
      const history = await loadSessionHistory(session.id, validation.data);
      const summarizer = compactionModel(model);
      const admission = await admitSideCall(session, {
        model: summarizer,
        contextTokens: billableContextTokens(
          {
            contextTokens: estimateContextTokens(
              compactedHistory(history.messages, history.compaction),
              null,
            ),
            reportedTokens: null,
          },
          summarizer,
        ),
        replyTokens: COMPACTION_REPLY_TOKENS,
      });
      if (!admission.ok) {
        const { refusal } = admission;
        return c.json(refusal, chatErrorStatus(refusal));
      }

      const compacted = await compactStoredSession({
        session,
        history,
        model,
        mode: toDbMode(mode),
        // The user asked, so a smaller saving than usual is still worth it.
        minSummarizedTokens: MIN_MANUAL_COMPACTION_TOKENS,
        abortSignal: c.req.raw.signal,
      });
      if (compacted.ok) {
        return c.json({ compacted: true, message: compacted.message });
      }
      switch (compacted.reason) {
        case "nothing_to_compact":
          return c.json({ compacted: false });
        case "failed":
          return c.json(compacted.error, chatErrorStatus(compacted.error));
      }
    },
  );

/**
 * Validates the history a client sent, against every tool: it can span
 * modes. A turn cancelled before its first chunk leaves an empty assistant
 * message in the CLI's history; drop it or the whole history is invalid.
 */
function validateHistory(messages: unknown[]) {
  return safeValidateUIMessages<CodingAgentUIMessage>({
    messages: withoutEmptyMessages(messages),
    metadataSchema: messageMetadataSchema.optional(),
    dataSchemas: messageDataSchemas,
    tools: storedCodingTools,
  });
}

/** Whether what was sent has one prompt, the same as the one stored, if any. */
async function isOnlyPrompt(
  db: Prisma.TransactionClient,
  sessionId: string,
  messages: readonly CodingAgentUIMessage[],
): Promise<boolean> {
  const [prompt, ...others] = messages.filter(({ role }) => role === "user");
  if (prompt === undefined || others.length > 0) {
    return false;
  }
  const stored = await db.message.findMany({
    where: { sessionId, role: MessageRole.user },
    select: { id: true, payload: true },
  });
  return stored.every(
    ({ id, payload }) =>
      id === prompt.id && Bun.deepEquals(payload, toJsonPayload(prompt)),
  );
}

/** What earlier requests of the reply being continued already used. */
async function storedUsage(
  sessionId: string,
  lastMessage: CodingAgentUIMessage | undefined,
): Promise<TokenUsage> {
  if (lastMessage?.role !== "assistant") {
    return NO_USAGE;
  }
  const row = await prisma.message.findFirst({
    where: { id: lastMessage.id, sessionId },
    select: { usage: true },
  });
  const usage = tokenUsageSchema.safeParse(row?.usage);
  return usage.success ? usage.data : NO_USAGE;
}

function getMissingProviderApiKey(
  provider: ReturnType<typeof getCodingModel>["provider"],
) {
  switch (provider) {
    case "anthropic":
      return process.env.ANTHROPIC_API_KEY ? null : "ANTHROPIC_API_KEY";
    case "openai":
      return process.env.OPENAI_API_KEY ? null : "OPENAI_API_KEY";
  }
}
