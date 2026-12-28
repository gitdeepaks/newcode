import type { LanguageModelUsage } from "ai";
import { z } from "zod";
import type { CodingModelConfig } from "./models";

const tokenCount = z.number().int().nonnegative();

/** Tokens used by one or more model calls, and what the provider charges. */
export const tokenUsageSchema = z.object({
  /** All input, cache reads and writes included. */
  inputTokens: tokenCount,
  /** Input read from the prompt cache. */
  cachedInputTokens: tokenCount,
  /** Input written to the prompt cache. */
  cacheWriteTokens: tokenCount,
  /** All output, reasoning included. */
  outputTokens: tokenCount,
  reasoningTokens: tokenCount,
  costUsd: z.number().nonnegative(),
});

export type TokenUsage = z.infer<typeof tokenUsageSchema>;

export const NO_USAGE: TokenUsage = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  costUsd: 0,
};

/**
 * Provider cost in USD from the registry's per-million-token prices: uncached
 * input, cache reads and cache writes each at their own price, plus output.
 * A model with no price for cache reads or writes is charged its full input
 * price for them.
 *
 * `usage` must be one model call: a long prompt is priced per request, so
 * summed tokens would land in the wrong price band.
 */
export function usageCostUsd(
  pricing: CodingModelConfig["pricing"],
  usage: Omit<TokenUsage, "costUsd" | "reasoningTokens">,
): number {
  const price = pricesFor(pricing, usage.inputTokens);
  const uncachedTokens =
    usage.inputTokens - usage.cachedInputTokens - usage.cacheWriteTokens;
  return (
    (uncachedTokens * price.input +
      usage.cachedInputTokens * price.cacheRead +
      usage.cacheWriteTokens * price.cacheWrite +
      usage.outputTokens * price.output) /
    1_000_000
  );
}

/** What a million tokens of each kind cost in a call with so much input. */
export function pricesFor(
  pricing: CodingModelConfig["pricing"],
  inputTokens: number,
): Record<"input" | "cacheRead" | "cacheWrite" | "output", number> {
  const { longPrompt } = pricing;
  const isLong =
    longPrompt !== undefined && inputTokens > longPrompt.aboveInputTokens;
  const inputMultiplier = isLong ? longPrompt.inputMultiplier : 1;
  const outputMultiplier = isLong ? longPrompt.outputMultiplier : 1;
  const input = pricing.inputUsdPerMillionTokens;
  return {
    input: input * inputMultiplier,
    cacheRead:
      (pricing.cachedInputUsdPerMillionTokens ?? input) * inputMultiplier,
    cacheWrite:
      (pricing.cacheWriteUsdPerMillionTokens ?? input) * inputMultiplier,
    output: pricing.outputUsdPerMillionTokens * outputMultiplier,
  };
}

/** The SDK's usage for one model call, priced for `model`. */
export function toTokenUsage(
  usage: LanguageModelUsage,
  model: Pick<CodingModelConfig, "pricing">,
): TokenUsage {
  const tokens = {
    inputTokens: reported(usage.inputTokens),
    cachedInputTokens: reported(usage.inputTokenDetails.cacheReadTokens),
    cacheWriteTokens: reported(usage.inputTokenDetails.cacheWriteTokens),
    outputTokens: reported(usage.outputTokens),
  };
  return {
    ...tokens,
    reasoningTokens: reported(usage.outputTokenDetails.reasoningTokens),
    costUsd: usageCostUsd(model.pricing, tokens),
  };
}

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
    costUsd: a.costUsd + b.costUsd,
  };
}

/** A count the provider left out means it has nothing to report: zero. */
function reported(tokens: number | undefined): number {
  return tokens === undefined ? 0 : tokens;
}
