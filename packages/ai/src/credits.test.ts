import { describe, expect, test } from "bun:test";
import { creditsForUsage } from "./credits";
import { type CodingModelId, getCodingModel } from "./models";
import { NO_USAGE, usageCostUsd } from "./usage";

// Worked out by hand from the prices in models.ts, at $0.02 a credit.
const examples: {
  name: string;
  id: CodingModelId;
  tokens: Partial<typeof NO_USAGE>;
  credits: number;
}[] = [
  {
    // 100,000 × $2/M + 10,000 × $10/M = $0.20 + $0.10 = $0.30
    name: "a heavy run",
    id: "claude-sonnet-5-5",
    tokens: { inputTokens: 100_000, outputTokens: 10_000 },
    credits: 15,
  },
  {
    // 10,000 × $2/M + 90,000 × $0.10/M + 10,000 × $10/M
    // = $0.02 + $0.009 + $0.10 = $0.129 = 6.45 credits
    name: "the same run with 90% of its input cached",
    id: "claude-sonnet-5-5",
    tokens: {
      inputTokens: 100_000,
      cachedInputTokens: 90_000,
      outputTokens: 10_000,
    },
    credits: 7,
  },
  {
    // 50,000 × $10/M + 2,000 × $40/M = $0.50 + $0.08 = $0.58
    name: "input written to the cache",
    id: "gpt-6.3-astra",
    tokens: {
      inputTokens: 50_000,
      cacheWriteTokens: 50_000,
      outputTokens: 2_000,
    },
    credits: 29,
  },
  {
    // 10,000 × $4/M + 5,000 × $20/M = $0.04 + $0.10 = $0.14
    name: "a cost that divides exactly, but not in floating point",
    id: "claude-opus-5-5",
    tokens: { inputTokens: 10_000, outputTokens: 5_000 },
    credits: 7,
  },
  {
    // 1,000 × $0.10/M + 100 × $0.50/M = $0.00015
    name: "a tiny reply",
    id: "claude-haiku-5-5",
    tokens: { inputTokens: 1_000, outputTokens: 100 },
    credits: 1,
  },
];

describe("creditsForUsage", () => {
  test.each(examples)("$name on $id costs $credits", (example) => {
    const costUsd = usageCostUsd(getCodingModel(example.id).pricing, {
      ...NO_USAGE,
      ...example.tokens,
    });

    expect(creditsForUsage({ costUsd })).toBe(example.credits);
  });

  test("no usage costs nothing", () => {
    expect(creditsForUsage(NO_USAGE)).toBe(0);
  });
});
