import { describe, expect, test } from "bun:test";
import { creditsForUsage } from "./credits";
import { type CodingModelId, getCodingModel } from "./models";
import { NO_USAGE, usageCostUsd } from "./usage";

// Worked out by hand from the prices in models.ts, with half the price as
// margin, at $0.02 a credit.
const examples: {
  name: string;
  id: CodingModelId;
  tokens: Partial<typeof NO_USAGE>;
  credits: number;
}[] = [
  {
    // 100,000 × $2/M + 10,000 × $10/M = $0.20 + $0.10 = $0.30, sold for $0.60
    name: "a heavy run",
    id: "claude-sonnet-5-5",
    tokens: { inputTokens: 100_000, outputTokens: 10_000 },
    credits: 30,
  },
  {
    // 10,000 × $2/M + 90,000 × $0.10/M + 10,000 × $10/M
    // = $0.02 + $0.009 + $0.10 = $0.129, sold for $0.258 = 12.9 credits
    name: "the same run with 90% of its input cached",
    id: "claude-sonnet-5-5",
    tokens: {
      inputTokens: 100_000,
      cachedInputTokens: 90_000,
      outputTokens: 10_000,
    },
    credits: 13,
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
    credits: 58,
  },
  {
    // 10,000 × $4/M + 5,000 × $20/M = $0.04 + $0.10 = $0.14
    name: "a cost that divides exactly, but not in floating point",
    id: "claude-opus-5-5",
    tokens: { inputTokens: 10_000, outputTokens: 5_000 },
    credits: 14,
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

    expect(creditsForUsage([{ modelId: example.id, costUsd }])).toBe(
      example.credits,
    );
  });

  test("no usage costs nothing", () => {
    expect(creditsForUsage([])).toBe(0);
    expect(creditsForUsage([{ modelId: "gpt-6-luna", costUsd: 0 }])).toBe(0);
  });

  test("a turn over several models is rounded up once", () => {
    // $0.011 + $0.004, sold for $0.03 = 1.5 credits. A stored record can name
    // a model that has left the registry: it keeps the standard margin.
    expect(
      creditsForUsage([
        { modelId: "claude-sonnet-5-5", costUsd: 0.011 },
        { modelId: "gpt-5.1", costUsd: 0.004 },
      ]),
    ).toBe(2);
  });
});
