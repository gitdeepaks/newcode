import { type FinishReason, type InferUIMessageChunk, isToolUIPart } from "ai";
import type { ChatError } from "newcode-ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";

type CodingAgentChunk = InferUIMessageChunk<CodingAgentUIMessage>;

/** Chunks a UI message stream sends before any content. */
const PREAMBLE_CHUNKS = new Set(["start", "start-step"]);

export type OpenedChatStream =
  | { ok: true; stream: ReadableStream<CodingAgentChunk> }
  | { ok: false; errorText: string };

/**
 * Reads a chat stream up to its first chunk with content. A provider error
 * before that (the retry policy has run out) comes back as `ok: false`, so
 * the route can answer with a typed JSON error and a real HTTP status
 * instead of a 200 stream. Otherwise the returned stream replays what was
 * read, then the rest.
 *
 * The AI SDK makes a chunk of an error that the provider sends. A connection
 * that breaks breaks the stream instead, and the CLI would take that for the
 * server's own. `toErrorText` gives the text for the chunk that ends it.
 */
export async function openChatStream(
  stream: ReadableStream<CodingAgentChunk>,
  toErrorText: (error: unknown) => string,
): Promise<OpenedChatStream> {
  const reader = readerWithErrors(stream, toErrorText);
  const buffered: CodingAgentChunk[] = [];
  for (;;) {
    const next = await reader.read();
    if (next.done) {
      break;
    }
    if (next.value.type === "error") {
      // Let the stream finish so its onFinish still records the turn.
      void drain(() => reader.read());
      return { ok: false, errorText: next.value.errorText };
    }
    buffered.push(next.value);
    if (!PREAMBLE_CHUNKS.has(next.value.type)) {
      break;
    }
  }

  return {
    ok: true,
    stream: new ReadableStream<CodingAgentChunk>({
      start(controller) {
        for (const chunk of buffered) {
          controller.enqueue(chunk);
        }
      },
      async pull(controller) {
        const next = await reader.read();
        if (next.done) {
          controller.close();
        } else {
          controller.enqueue(next.value);
        }
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    }),
  };
}

/**
 * Whether the turn is over, or its last step called tools and the CLI will
 * be back with their results. Mirrors when the CLI's `useChat` sends again.
 */
export function isTurnOver({
  responseMessage,
  isAborted,
  finishReason,
}: {
  responseMessage: CodingAgentUIMessage;
  isAborted: boolean;
  finishReason?: FinishReason | undefined;
}): boolean {
  if (
    isAborted ||
    finishReason === undefined ||
    finishReason === "error" ||
    // The reply ran into a limit. The CLI doesn't go on from there by itself.
    finishReason === "length"
  ) {
    return true;
  }
  const { parts } = responseMessage;
  const lastStep = parts.slice(
    parts.findLastIndex((part) => part.type === "step-start") + 1,
  );
  return !lastStep.some(isToolUIPart);
}

/** The HTTP status for a pre-stream ChatError. */
export function chatErrorStatus(error: ChatError) {
  switch (error.kind) {
    case "rate_limited":
      return 429;
    case "overloaded":
      return 503;
    case "timeout":
      return 504;
    case "context_overflow":
      return 400;
    case "auth":
      // The server's provider key failed, not the user's credentials.
      return 502;
    case "insufficient_credits":
    case "budget_exceeded":
      return 402;
    case "unknown":
      return 500;
  }
}

type ChunkReader = {
  read: () => Promise<
    { done: false; value: CodingAgentChunk } | { done: true; value?: undefined }
  >;
  cancel: (reason: unknown) => Promise<void>;
};

/** Reads `stream`; one that breaks gives an error chunk, then ends. */
function readerWithErrors(
  stream: ReadableStream<CodingAgentChunk>,
  toErrorText: (error: unknown) => string,
): ChunkReader {
  const reader = stream.getReader();
  let isBroken = false;
  return {
    async read() {
      if (isBroken) {
        return { done: true };
      }
      try {
        const { done, value } = await reader.read();
        return done ? { done } : { done, value };
      } catch (error) {
        isBroken = true;
        return {
          done: false,
          value: { type: "error", errorText: toErrorText(error) },
        };
      }
    },
    cancel: (reason) => reader.cancel(reason),
  };
}

async function drain(read: () => Promise<{ done: boolean }>) {
  try {
    while (!(await read()).done) {
      // Discard: the client already has its error response.
    }
  } catch {
    // The stream's onError already logged the failure.
  }
}
