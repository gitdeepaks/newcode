import { describe, expect, test } from "bun:test";
import type { LanguageModelUsage } from "ai";
import { getCodingModel } from "./models";
import { addUsage, NO_USAGE, toTokenUsage } from "./usage";

function sdkUsage({
  input,
  read,
  write,
  output,
  reasoning,
}: Record<
  "input" | "read" | "write" | "output" | "reasoning",
  number | undefined
>): LanguageModelUsage {
  return {
    inputTokens: input,
    inputTokenDetails: {
      noCacheTokens: undefined,
      cacheReadTokens: read,
      cacheWriteTokens: write,
    },
    outputTokens: output,
    outputTokenDetails: { textTokens: undefined, reasoningTokens: reasoning },
    totalTokens: undefined,
  };
}

describe("toTokenUsage", () => {
  test("prices each kind of Sonnet input at its own rate", () => {
    const usage = toTokenUsage(
      sdkUsage({
        input: 100_000,
        read: 80_000,
        write: 15_000,
        output: 2_000,
        reasoning: 500,
      }),
      getCodingModel("claude-sonnet-5-5"),
    );

    // Uncached 5,000 × $2.00/M  = $0.010
    // Reads   80,000 × $0.10/M  = $0.008
    // Writes  15,000 × $2.50/M  = $0.0375
    // Output   2,000 × $10.00/M = $0.020 (reasoning is part of it)
    expect(usage.costUsd).toBeCloseTo(0.0755, 10);
    expect(usage).toMatchObject({
      inputTokens: 100_000,
      cachedInputTokens: 80_000,
      cacheWriteTokens: 15_000,
      outputTokens: 2_000,
      reasoningTokens: 500,
    });
  });

  test("counts a provider leaves out are zero", () => {
    const usage = toTokenUsage(
      sdkUsage({
        input: 100_000,
        read: undefined,
        write: undefined,
        output: undefined,
        reasoning: undefined,
      }),
      getCodingModel("gpt-6-luna"),
    );

    expect(usage).toEqual({
      ...NO_USAGE,
      inputTokens: 100_000,
      costUsd: 0.01,
    });
  });
});

describe("long prompts", () => {
  // Half the input read from the cache, and 1,000 tokens of output.
  const priced = (
    modelId: "claude-haiku-5-5" | "gpt-6.2-sol" | "claude-sonnet-5-5",
    input: number,
  ) =>
    toTokenUsage(
      sdkUsage({
        input,
        read: input / 2,
        write: 0,
        output: 1_000,
        reasoning: 0,
      }),
      getCodingModel(modelId),
    ).costUsd;

  test("Haiku costs five times more past 100k input, cached or not", () => {
    // 50,000 × $0.10/M + 50,000 × $0.01/M + 1,000 × $0.50/M.
    expect(priced("claude-haiku-5-5", 100_000)).toBeCloseTo(0.006, 10);
    // (60,000 × $0.10/M + 60,000 × $0.01/M + 1,000 × $0.50/M) × 5.
    expect(priced("claude-haiku-5-5", 120_000)).toBeCloseTo(0.0355, 10);
  });

  test("GPT-6 doubles input and adds half to output past 272k", () => {
    // (150,000 × $2/M + 150,000 × $0.10/M) × 2 + 1,000 × $10/M × 1.5.
    expect(priced("gpt-6.2-sol", 300_000)).toBeCloseTo(0.645, 10);
  });

  test("Sonnet costs the same at any size", () => {
    // 150,000 × $2/M + 150,000 × $0.10/M + 1,000 × $10/M.
    expect(priced("claude-sonnet-5-5", 300_000)).toBeCloseTo(0.325, 10);
  });
});

test("addUsage sums every field", () => {
  const one = {
    inputTokens: 1,
    cachedInputTokens: 2,
    cacheWriteTokens: 3,
    outputTokens: 4,
    reasoningTokens: 5,
    costUsd: 0.25,
  };
  expect(addUsage(one, { ...one, costUsd: 0.5 })).toEqual({
    inputTokens: 2,
    cachedInputTokens: 4,
    cacheWriteTokens: 6,
    outputTokens: 8,
    reasoningTokens: 10,
    costUsd: 0.75,
  });
});
