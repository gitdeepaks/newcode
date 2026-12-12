import { APICallError } from "ai";
import type { ChatError } from "./chat-error";
import {
  ProviderConnectionError,
  ProviderTimeoutError,
  retryAfterSeconds,
} from "./provider-retry";

const CONTEXT_OVERFLOW =
  /prompt is too long|context_length_exceeded|context window|maximum context length/i;

/** Maps a provider failure to the ChatError the CLI shows. */
export function toChatError(error: unknown): ChatError {
  const message = error instanceof Error ? error.message : String(error);
  if (hasCause(error, ProviderTimeoutError)) {
    return { kind: "timeout", message };
  }
  // Retries are spent, or the connection broke mid-reply.
  if (hasCause(error, ProviderConnectionError)) {
    return { kind: "overloaded", message };
  }
  if (!APICallError.isInstance(error)) {
    return { kind: "unknown", message };
  }

  const status = error.statusCode;
  if (status === 429) {
    return {
      kind: "rate_limited",
      retryAfterSeconds: retryAfterSeconds(error.responseHeaders),
      message,
    };
  }
  if (status === 401 || status === 403) {
    return { kind: "auth", message };
  }
  if (CONTEXT_OVERFLOW.test(`${message} ${error.responseBody ?? ""}`)) {
    return { kind: "context_overflow", message };
  }
  if (status !== undefined && status >= 500) {
    return { kind: "overloaded", message };
  }
  return { kind: "unknown", message };
}

/** Whether an error is of `type` or wraps one, as the SDK does with ours. */
function hasCause(
  error: unknown,
  type: typeof ProviderTimeoutError | typeof ProviderConnectionError,
): boolean {
  if (error instanceof type) {
    return true;
  }
  return error instanceof Error && hasCause(error.cause, type);
}
