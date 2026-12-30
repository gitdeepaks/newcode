import { describe, expect, test } from "bun:test";
import type { CustomAgent } from "../definitions/agent-definition";
import { getCodingModel } from "../models";
import { call, result, user } from "../testing/messages";
import {
  billableContextTokens,
  contextTokenBudget,
  estimateContextTokens,
  shouldCompact,
} from "./budget";

const HAIKU = getCodingModel("claude-haiku-5-5");
const SONNET = getCodingModel("claude-sonnet-5-5");

describe("contextTokenBudget", () => {
  test("caps at 120k, or 80% of the input size where the price goes up", () => {
    // Sonnet: (1,000,000 − 128,000) × 0.8 = 697,600 → capped at 120,000.
    expect(contextTokenBudget(SONNET)).toBe(120_000);
    // Haiku: its price rises past 100,000 × 0.8 = 80,000.
    expect(contextTokenBudget(HAIKU)).toBe(80_000);
  });

  test("a small window leaves room for the reply", () => {
    // (200,000 − 64,000) × 0.8 = 108,800.
    expect(
      contextTokenBudget({
        limits: { contextTokens: 200_000, maxOutputTokens: 64_000 },
        pricing: SONNET.pricing,
      }),
    ).toBe(108_800);
  });
});

describe("shouldCompact", () => {
  test.each([
    { name: "Haiku just under", model: HAIKU, tokens: 79_999, want: false },
    { name: "Haiku at budget", model: HAIKU, tokens: 80_000, want: true },
    { name: "Sonnet, same count", model: SONNET, tokens: 80_000, want: false },
    { name: "Sonnet at its cap", model: SONNET, tokens: 120_000, want: true },
  ])("$name → $want", ({ model, tokens, want }) => {
    expect(shouldCompact({ contextTokens: tokens }, model)).toBe(want);
  });
});

describe("estimateContextTokens", () => {
  const history = [user("go"), call("a"), result("a", "x".repeat(4_000))];

  test("adds only what came after the reported count", () => {
    // The result is 4,000 characters plus about 130 of JSON: 1,000–1,050.
    const tokens = estimateContextTokens(history, 50_000);

    expect(tokens).toBeGreaterThan(51_000);
    expect(tokens).toBeLessThan(51_050);
  });

  test("is exactly the provider's count right after a reply", () => {
    expect(estimateContextTokens(history.slice(0, 2), 50_000)).toBe(50_000);
  });

  test("estimates everything when there is no reported count", () => {
    const tokens = estimateContextTokens(history, null);

    expect(tokens).toBeGreaterThan(1_000);
    expect(tokens).toBeLessThan(1_150);
  });
});

describe("billableContextTokens", () => {
  test("rounds up only what no provider has counted", () => {
    // 10,000 counted, 1,000 new ones that could be 1,700.
    expect(
      billableContextTokens(
        { contextTokens: 11_000, reportedTokens: 10_000 },
        SONNET,
      ),
    ).toBe(11_700);
  });

  test("adds the system prompt to a first call", () => {
    expect(
      billableContextTokens(
        { contextTokens: 1_000, reportedTokens: null },
        SONNET,
      ),
    ).toBe(8_700);
  });

  test("counts no more history than the model is sent", () => {
    expect(
      billableContextTokens(
        { contextTokens: 500_000, reportedTokens: 500_000 },
        SONNET,
      ),
    ).toBe(120_000);
  });

  test("counts an agent's own prompt, also after the provider counted once", () => {
    // 4,000 characters, 1,000 tokens that could be 1,700, and a little JSON.
    const agent = {
      kind: "custom",
      source: "project",
      definition: {
        name: "reviewer",
        description: "Reviews",
        use: "all",
        tools: ["read_file"],
        model: null,
        limits: {},
        prompt: "x".repeat(4_000),
      },
    } satisfies CustomAgent;
    for (const reportedTokens of [null, 10_000]) {
      const history = { contextTokens: 10_000, reportedTokens };
      const extra =
        billableContextTokens({ ...history, agent }, SONNET) -
        billableContextTokens(history, SONNET);
      expect(extra).toBeGreaterThanOrEqual(1_700);
      expect(extra).toBeLessThan(1_850);
    }
  });

  test("counts the subagents that `task` lists", () => {
    const subagents = Array.from({ length: 20 }, (_, index) => ({
      name: `agent-${index}`,
      description: "x".repeat(200),
    }));
    const history = { contextTokens: 10_000, reportedTokens: 10_000 };
    const extra =
      billableContextTokens({ ...history, subagents }, SONNET) -
      billableContextTokens(history, SONNET);
    // 4,000 characters of descriptions, at up to 1.7 / 4 tokens each.
    expect(extra).toBeGreaterThanOrEqual(1_700);
    expect(extra).toBeLessThan(2_300);
  });
});
