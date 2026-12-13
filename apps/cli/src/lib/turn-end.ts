import { type FinishReason, isToolUIPart, type UIMessage } from "ai";
import type { TurnEnd } from "newcode-ai/client";
import { cutOffBy } from "./reply-cut-off";

/**
 * How a request left the turn: null while the model waits for tool results,
 * and so will go on. Mirrors the server's `isTurnOver`.
 */
export function turnEnd({
  message,
  isAbort,
  isError,
  finishReason,
}: {
  message: Pick<UIMessage, "metadata" | "parts">;
  isAbort: boolean;
  isError: boolean;
  finishReason?: FinishReason | "interrupted" | undefined;
}): TurnEnd | null {
  if (isAbort) {
    return "stopped";
  }
  if (isError || finishReason === "interrupted") {
    return "error";
  }
  if (cutOffBy(message) !== undefined || finishReason === "content-filter") {
    return "cut-off";
  }
  const { parts } = message;
  const lastStep = parts.slice(
    parts.findLastIndex(({ type }) => type === "step-start") + 1,
  );
  return lastStep.some(isToolUIPart) ? null : "model";
}
