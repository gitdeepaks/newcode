import { zValidator } from "@hono/zod-validator";
import {
  MessageRole,
  prisma,
  SessionEventKind,
  toJsonPayload,
} from "@newcode/db";
import {
  consumeStream,
  createUIMessageStreamResponse,
  generateId,
  safeValidateUIMessages,
} from "ai";
import { Hono } from "hono";
import {
  allCodingTools,
  availableCodingModelIdSchema,
  getCodingModel,
  isEmptyMessage,
  messageMetadataSchema,
  modeSchema,
  NO_USAGE,
  parseChatError,
  projectContextSchema,
  shouldCompact,
  type TokenUsage,
  tokenUsageSchema,
  withoutEmptyMessages,
} from "newcode-ai";
import {
  buildModelContext,
  type CodingAgentUIMessage,
  compactedHistory,
  createCodingAgent,
  estimateContextTokens,
  generateRecommendedNextPrompt,
  toChatError,
} from "newcode-ai/server";
import { z } from "zod";
import { chatErrorStatus, openChatStream } from "../lib/chat-stream";
import {
  compactionFailedRecently,
  compactStoredSession,
  loadSessionHistory,
} from "../lib/compaction";
import { toDbMode } from "../lib/mode-mapping";
import { getPaymentsService } from "../lib/payments";
import { reportedContextTokens } from "../lib/stored-compaction";
import { createUsageMeter } from "../lib/usage-meter";
import type { AuthVariables } from "../middleware/auth";
import { type CreditVariables, requireCredits } from "../middleware/credits";

const chatParamSchema = z.object({ sessionId: z.string().min(1) });
const chatRequestSchema = z.object({
  messages: z.array(z.unknown()).min(1),
  mode: modeSchema,
  modelId: availableCodingModelIdSchema,
  // CLIs from before Day 3 send none.
  projectContext: projectContextSchema.nullable().default(null),
});
const placeholderRequestSchema = z.object({
  messages: z.array(z.unknown()).min(1),
  mode: modeSchema,
  modelId: availableCodingModelIdSchema,
});
const compactRequestSchema = placeholderRequestSchema;

/** Below this, the summary `/compact` writes could outweigh what it saves. */
const MIN_MANUAL_COMPACTION_TOKENS = 2_000;

export const chatRoutes = new Hono<AuthVariables & CreditVariables>()
  .post(
    "/:sessionId",
    requireCredits(1),
    zValidator("param", chatParamSchema),
    zValidator("json", chatRequestSchema),
    async (c) => {
      const { sessionId } = c.req.valid("param");
      const { messages, mode, modelId, projectContext } = c.req.valid("json");
      const userId = c.get("userId");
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

      const session = await prisma.session.findFirst({
        where: { id: sessionId, userId },
      });
      if (!session) {
        return c.json({ error: "Session not found" }, 404);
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

      // Persist only the tail of the messages array — the rest is prior history
      // already written on previous turns. Upsert keyed by UIMessage.id so a
      // client retry stays idempotent.
      const lastMessage = validation.data.at(-1);
      if (lastMessage && lastMessage.role === "user") {
        await prisma.message.upsert({
          where: { id: lastMessage.id },
          create: {
            id: lastMessage.id,
            sessionId: session.id,
            role: MessageRole.user,
            mode: toDbMode(mode),
            payload: toJsonPayload(lastMessage),
          },
          update: {},
        });
      }

      await prisma.sessionEvent.create({
        data: {
          sessionId: session.id,
          kind: SessionEventKind.stream_start,
          payload: {},
        },
      });

      const abortSignal = c.req.raw.signal;
      const history = await loadSessionHistory(session.id, validation.data);
      let { compaction } = history;
      let sessionCostUsd = session.totalCostUsd.toNumber();

      const contextTokens = estimateContextTokens(
        compactedHistory(history.messages, compaction),
        reportedContextTokens(validation.data, compaction),
      );
      if (
        shouldCompact({ contextTokens }, model) &&
        !(await compactionFailedRecently(session.id))
      ) {
        const compacted = await compactStoredSession({
          session: { id: session.id, costUsd: sessionCostUsd },
          history,
          model,
          mode: toDbMode(mode),
          abortSignal,
        });
        // If it failed, carry on: buildModelContext prunes what doesn't fit.
        if (compacted.ok) {
          ({ compaction, sessionCostUsd } = compacted);
        }
      }

      const usageMeter = createUsageMeter({
        model,
        previousUsage: await storedUsage(session.id, lastMessage),
        previousSessionCostUsd: sessionCostUsd,
        compactionId: compaction === null ? null : compaction.id,
      });

      const agent = createCodingAgent(mode, modelId, { projectContext });
      const result = await agent.stream({
        prompt: buildModelContext({
          messages: history.messages,
          model,
          compaction,
        }),
        abortSignal,
      });

      const stream = result.toUIMessageStream<CodingAgentUIMessage>({
        originalMessages: validation.data,
        sendReasoning: true,
        generateMessageId: generateId,
        // After each model call, so a turn stopped midway keeps the count
        // of the calls that finished.
        messageMetadata: ({ part }) =>
          part.type === "finish-step"
            ? usageMeter.record(part.usage)
            : undefined,
        onFinish: async ({ responseMessage, isAborted, finishReason }) => {
          // Preserve the original UI messages for id reuse on automatic tool
          // roundtrips; buildModelContext trims only what the model sees.
          // A turn aborted before its first chunk has no parts; storing it
          // would make the session's history fail validation on reload.
          if (!isEmptyMessage(responseMessage)) {
            await prisma.message.upsert({
              where: { id: responseMessage.id },
              create: {
                id: responseMessage.id,
                sessionId: session.id,
                role: MessageRole.assistant,
                mode: toDbMode(mode),
                model: modelId,
                payload: toJsonPayload(responseMessage),
                usage: usageMeter.messageUsage(),
              },
              update: {
                model: modelId,
                payload: toJsonPayload(responseMessage),
                usage: usageMeter.messageUsage(),
              },
            });
          }
          const { costUsd } = usageMeter.requestUsage();
          if (costUsd > 0) {
            await prisma.session.update({
              where: { id: session.id },
              data: { totalCostUsd: { increment: costUsd } },
            });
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

          if (!isAborted) {
            try {
              await getPaymentsService().ingestUsage({
                externalCustomerId: userId,
                credits: 1,
                metadata: {
                  sessionId: session.id,
                  modelId,
                  mode,
                  finishReason: finishReason ?? "unknown",
                  aborted: false,
                },
              });
            } catch (error) {
              const message =
                error instanceof Error ? error.message : String(error);
              await prisma.sessionEvent.create({
                data: {
                  sessionId: session.id,
                  kind: SessionEventKind.stream_error,
                  payload: { message, source: "usage_ingestion" },
                },
              });
            }
          }
        },
        // The error text is a ChatError as JSON, which the CLI parses.
        onError: (error) => {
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
        },
      });

      // A failure before the first content chunk gets a typed JSON reply
      // with a real status; later failures stay in the stream.
      const opened = await openChatStream(stream);
      if (!opened.ok) {
        const chatError = parseChatError(opened.errorText) ?? {
          kind: "unknown",
          message: opened.errorText,
        };
        return c.json(chatError, chatErrorStatus(chatError));
      }

      return createUIMessageStreamResponse({
        stream: opened.stream,
        headers: { "Cache-Control": "no-cache" },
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
      const { messages } = c.req.valid("json");
      const userId = c.get("userId");

      const session = await prisma.session.findFirst({
        where: { id: sessionId, userId },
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

      try {
        const history = await loadSessionHistory(session.id, validation.data);
        const placeholder = await generateRecommendedNextPrompt({
          messages: compactedHistory(history.messages, history.compaction),
          abortSignal: c.req.raw.signal,
        });

        return c.json({ placeholder: placeholder.trim() });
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
    requireCredits(1),
    zValidator("param", chatParamSchema),
    zValidator("json", compactRequestSchema),
    async (c) => {
      const { sessionId } = c.req.valid("param");
      const { messages, mode, modelId } = c.req.valid("json");
      const userId = c.get("userId");

      const session = await prisma.session.findFirst({
        where: { id: sessionId, userId },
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

      const compacted = await compactStoredSession({
        session: { id: session.id, costUsd: session.totalCostUsd.toNumber() },
        history: await loadSessionHistory(session.id, validation.data),
        model: getCodingModel(modelId),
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
    tools: allCodingTools,
  });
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
