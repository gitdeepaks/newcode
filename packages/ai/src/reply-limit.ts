import { exactCredits, USD_PER_CREDIT } from "./credits";
import type { CodingModelConfig } from "./models";
import { usageCostUsd } from "./usage";

/**
 * How long a reply a balance can pay for. The server sends the provider that
 * limit, so a user can spend their last credits without overdrawing.
 */

/** Room for a reply that a turn needs to start, in tokens. */
export const MIN_REPLY_TOKENS = 8_000;

/** The same for going on with a turn: enough for a small edit. */
export const MIN_CONTINUED_REPLY_TOKENS = 1_000;

/** Roughly what a session's first call carries before any conversation. */
export const FRESH_CONTEXT_TOKENS = 8_000;

type Call = {
  model: CodingModelConfig;
  /** Everything sent, priced as if none of it were cached. */
  contextTokens: number;
};

/** Credits that cover a call with a reply of up to `replyTokens`. */
export function creditsForCall(call: Call & { replyTokens: number }): number {
  return Math.ceil(exactCreditsForCall(call));
}

/** The same before rounding up, as a turn's calls are charged together. */
export function exactCreditsForCall({
  model,
  contextTokens,
  replyTokens,
}: Call & { replyTokens: number }): number {
  return exactCredits([
    {
      modelId: model.id,
      costUsd: callCostUsd({ model, contextTokens }, replyTokens),
    },
  ]);
}

/**
 * The longest reply `credits` can pay for, up to the model's own limit. Zero
 * if they don't cover even the context.
 */
export function affordableReplyTokens({
  credits,
  spentUsd = 0,
  ...call
}: Call & {
  credits: number;
  /** Provider cost already incurred out of `credits`. */
  spentUsd?: number;
}): number {
  const { model } = call;
  const limitUsd =
    credits * USD_PER_CREDIT * (1 - model.creditCost.targetGrossMargin);
  const contextUsd = callCostUsd(call, 0);
  const tokenUsd = (callCostUsd(call, 1_000_000) - contextUsd) / 1_000_000;
  const tokens = (limitUsd - spentUsd - contextUsd) / tokenUsd;
  // Rounded first: 8,000 can come out as 7,999.9999999 in floating point.
  return Math.min(
    model.limits.maxOutputTokens,
    Math.max(0, Math.floor(Number(tokens.toFixed(3)))),
  );
}

function callCostUsd(
  { model, contextTokens }: Call,
  outputTokens: number,
): number {
  return usageCostUsd(model.pricing, {
    inputTokens: contextTokens,
    cachedInputTokens: 0,
    cacheWriteTokens: contextTokens,
    outputTokens,
  });
}
