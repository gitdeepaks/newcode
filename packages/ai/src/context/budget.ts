import type { ModelMessage, ToolResultPart } from "ai";
import type { CodingModelConfig } from "../models";

/**
 * The most history one model call carries, in tokens. Every tool round-trip
 * resends the history, so on a 1M-token model this, not the window, is what
 * keeps a long session affordable.
 */
export const MAX_CONTEXT_TOKEN_BUDGET = 120_000;

/**
 * Share of a hard limit that the budget may fill: the window left after the
 * output reservation, or the input size where a model's price goes up. Token
 * counts are partly estimates, so leave room for them to run high.
 */
const LIMIT_SHARE = 0.8;

const CHARS_PER_TOKEN = 4;

/** What decides how much history a model may be sent. */
export type ModelLimits = Pick<CodingModelConfig, "limits" | "pricing">;

/** The history budget for one model call to `model`, in tokens. */
export function contextTokenBudget(model: ModelLimits): number {
  const { contextTokens, maxOutputTokens } = model.limits;
  const { longPrompt } = model.pricing;
  const limit = Math.min(
    contextTokens - maxOutputTokens,
    longPrompt === undefined ? Infinity : longPrompt.aboveInputTokens,
  );
  return Math.min(MAX_CONTEXT_TOKEN_BUDGET, Math.floor(limit * LIMIT_SHARE));
}

/** Whether a conversation has outgrown the model's budget. */
export function shouldCompact(
  { contextTokens }: { contextTokens: number },
  model: ModelLimits,
  budgetTokens = contextTokenBudget(model),
): boolean {
  return contextTokens >= budgetTokens;
}

/** A rough token count: serialized characters divided by four. */
export function estimateTokens(
  value: ModelMessage | readonly ModelMessage[] | ToolResultPart["output"],
): number {
  return Math.ceil(JSON.stringify(value).length / CHARS_PER_TOKEN);
}

/**
 * Tokens the next model call will carry. `reportedTokens` is the provider's
 * count as of the last reply, so only what came after that reply (tool
 * results, a new prompt) is estimated. With no usable count, everything is.
 */
export function estimateContextTokens(
  messages: readonly ModelMessage[],
  reportedTokens: number | null,
): number {
  if (reportedTokens === null) {
    return estimateTokens(messages);
  }
  const lastReply = messages.findLastIndex(
    (message) => message.role === "assistant",
  );
  const newMessages = messages.slice(lastReply + 1);
  return newMessages.length === 0
    ? reportedTokens
    : reportedTokens + estimateTokens(newMessages);
}
