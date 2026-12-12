import { expect, test } from "bun:test";
import type { LanguageModelUsage } from "ai";
import { getCodingModel, NO_USAGE } from "newcode-ai";
import { createUsageMeter } from "./usage-meter";

function call(input: number, output: number): LanguageModelUsage {
  return {
    inputTokens: input,
    inputTokenDetails: {
      noCacheTokens: input,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    outputTokens: output,
    outputTokenDetails: { textTokens: output, reasoningTokens: 0 },
    totalTokens: input + output,
  };
}

test("adds each call to the reply and the session, and reports the last call's size", () => {
  // The reply's earlier round-trips used $0.50; the session $2 in all.
  const meter = createUsageMeter({
    model: getCodingModel("claude-haiku-5-5"),
    previousUsage: {
      ...NO_USAGE,
      inputTokens: 400_000,
      outputTokens: 20_000,
      costUsd: 0.5,
    },
    previousSessionCostUsd: 2,
    compactionId: "c1",
  });

  // 10,000 × $0.10/M + 1,000 × $0.50/M = $0.0015.
  meter.record(call(10_000, 1_000));
  // 12,000 × $0.10/M + 2,000 × $0.50/M = $0.0022.
  const metadata = meter.record(call(12_000, 2_000));

  expect(metadata.contextTokens).toBe(14_000);
  expect(metadata.usage.inputTokens).toBe(422_000);
  expect(metadata.usage.outputTokens).toBe(23_000);
  expect(metadata.usage.costUsd).toBeCloseTo(0.5037, 10);
  expect(metadata.sessionCostUsd).toBeCloseTo(2.0037, 10);
  expect(metadata.compactionId).toBe("c1");
  // Only this request's share is added to the session's stored total.
  expect(meter.requestUsage().costUsd).toBeCloseTo(0.0037, 10);
  expect(meter.messageUsage()).toEqual(metadata.usage);
});

test("a request that never reached the model leaves the totals alone", () => {
  const meter = createUsageMeter({
    model: getCodingModel("claude-haiku-5-5"),
    previousUsage: NO_USAGE,
    previousSessionCostUsd: 0,
    compactionId: null,
  });

  expect(meter.requestUsage().costUsd).toBe(0);
  expect(meter.messageUsage()).toEqual(NO_USAGE);
});
