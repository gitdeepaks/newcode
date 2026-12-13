import { describe, expect, test } from "bun:test";
import { type CodingModelId, codingModelIds, getCodingModel } from "./models";
import { affordableReplyTokens, creditsForCall } from "./reply-limit";

describe("creditsForCall", () => {
  // Context × cache-write price + reply × output price, doubled for the
  // margin, at $0.02 a credit.
  test.each<{ id: CodingModelId; contextTokens: number; credits: number }>([
    // 5,000 × $2.50/M + 8,000 × $10/M = $0.0925 = 9.25 credits
    { id: "claude-sonnet-5-5", contextTokens: 5_000, credits: 10 },
    // 120,000 × $2.50/M + 8,000 × $10/M = $0.38
    { id: "claude-sonnet-5-5", contextTokens: 120_000, credits: 38 },
    // 120,000 × $10/M + 8,000 × $40/M = $1.52
    { id: "gpt-6.3-astra", contextTokens: 120_000, credits: 152 },
    // 5,000 × $0.125/M + 8,000 × $0.50/M = $0.0046
    { id: "claude-haiku-5-5", contextTokens: 5_000, credits: 1 },
  ])("$id with $contextTokens tokens sent takes $credits", (example) => {
    expect(
      creditsForCall({
        model: getCodingModel(example.id),
        contextTokens: example.contextTokens,
        replyTokens: 8_000,
      }),
    ).toBe(example.credits);
  });
});

describe("affordableReplyTokens", () => {
  const sonnet = getCodingModel("claude-sonnet-5-5");

  test("is what the credits leave after the context", () => {
    // 10 credits buy $0.10 of model time. Less 5,000 × $2.50/M = $0.0125,
    // that is $0.0875 at $10/M.
    const call = { model: sonnet, contextTokens: 5_000, credits: 10 };

    expect(affordableReplyTokens(call)).toBe(8_750);
    expect(affordableReplyTokens({ ...call, spentUsd: 0.05 })).toBe(3_750);
  });

  test("stops at the model's own limit", () => {
    expect(
      affordableReplyTokens({
        model: sonnet,
        contextTokens: 5_000,
        credits: 1_000,
      }),
    ).toBe(128_000);
  });

  test("is zero when the credits don't cover the context, or are overdrawn", () => {
    for (const credits of [1, 0, -20]) {
      expect(
        affordableReplyTokens({ model: sonnet, contextTokens: 5_000, credits }),
      ).toBe(0);
    }
  });

  test.each(codingModelIds)(
    "on %s, the credits a call takes pay for its reply",
    (id) => {
      const model = getCodingModel(id);
      for (const contextTokens of [0, 4_021, 99_999, 120_000, 300_000]) {
        const call = { model, contextTokens };
        const credits = creditsForCall({ ...call, replyTokens: 8_000 });
        expect(
          affordableReplyTokens({ ...call, credits }),
        ).toBeGreaterThanOrEqual(8_000);
      }
    },
  );
});
