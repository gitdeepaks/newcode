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
      getCodingModel("claude-sonnet-4-6"),
    );

    // Uncached 5,000 × $3.00/M  = $0.015
    // Reads   80,000 × $0.30/M  = $0.024
    // Writes  15,000 × $3.75/M  = $0.05625
    // Output   2,000 × $15.00/M = $0.030 (reasoning is part of it)
    expect(usage.costUsd).toBeCloseTo(0.12525, 10);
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
        input: 1_000_000,
        read: undefined,
        write: undefined,
        output: undefined,
        reasoning: undefined,
      }),
      getCodingModel("gpt-6-luna"),
    );

    expect(usage).toEqual({
      ...NO_USAGE,
      inputTokens: 1_000_000,
      costUsd: 0.1,
    });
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
