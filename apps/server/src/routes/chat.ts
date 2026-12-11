import { zValidator } from "@hono/zod-validator";
import {
  MessageRole,
  prisma,
  SessionEventKind,
  toJsonPayload,
} from "@newcode/db";
import {
  consumeStream,
  convertToModelMessages,
  createUIMessageStreamResponse,
  generateId,
  safeValidateUIMessages,
} from "ai";
import { Hono } from "hono";
import {
  allCodingTools,
  codingModelIdSchema,
  getCodingModel,
  isEmptyMessage,
  modeSchema,
  parseChatError,
  projectContextSchema,
  withoutEmptyMessages,
} from "newcode-ai";
import {
  buildModelContext,
  type CodingAgentUIMessage,
  createCodingAgent,
  generateRecommendedNextPrompt,
  toChatError,
} from "newcode-ai/server";
import { z } from "zod";
import { chatErrorStatus, openChatStream } from "../lib/chat-stream";
import { toDbMode } from "../lib/mode-mapping";
import { getPaymentsService } from "../lib/payments";
import type { AuthVariables } from "../middleware/auth";
import { type CreditVariables, requireCredits } from "../middleware/credits";

const chatParamSchema = z.object({ sessionId: z.string().min(1) });
const chatRequestSchema = z.object({
  messages: z.array(z.unknown()).min(1),
  mode: modeSchema,
  modelId: codingModelIdSchema,
  // CLIs from before Day 3 send none.
  projectContext: projectContextSchema.nullable().default(null),
});
const placeholderRequestSchema = z.object({
  messages: z.array(z.unknown()).min(1),
  mode: modeSchema,
  modelId: codingModelIdSchema,
});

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

      // A turn cancelled before its first chunk leaves an empty assistant
      // message in the CLI's history; drop it or the whole history is invalid.
      const validation = await safeValidateUIMessages<CodingAgentUIMessage>({
        messages: withoutEmptyMessages(messages),
        tools: allCodingTools,
      });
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

      const agent = createCodingAgent(mode, modelId, { projectContext });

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

      // History can span multiple modes, so validate and convert it against the
      // full tool universe even when the active turn uses a narrower mode.
      const modelMessages = await convertToModelMessages(validation.data, {
        tools: allCodingTools,
      });
      const result = await agent.stream({
        prompt: buildModelContext({ messages: modelMessages, model }),
        abortSignal: c.req.raw.signal,
      });

      const stream = result.toUIMessageStream<CodingAgentUIMessage>({
        originalMessages: validation.data,
        sendReasoning: true,
        generateMessageId: generateId,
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
              },
              update: {
                model: modelId,
                payload: toJsonPayload(responseMessage),
              },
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

      // A turn cancelled before its first chunk leaves an empty assistant
      // message in the CLI's history; drop it or the whole history is invalid.
      const validation = await safeValidateUIMessages<CodingAgentUIMessage>({
        messages: withoutEmptyMessages(messages),
        tools: allCodingTools,
      });
      if (!validation.success) {
        return c.json(
          { error: "Invalid messages", message: validation.error.message },
          400,
        );
      }

      try {
        const modelMessages = await convertToModelMessages(validation.data, {
          tools: allCodingTools,
        });
        const placeholder = await generateRecommendedNextPrompt({
          messages: modelMessages,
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
  );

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
