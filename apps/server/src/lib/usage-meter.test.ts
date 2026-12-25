import { describe, expect, test } from "bun:test";
import type {
  FinishReason,
  LanguageModelUsage,
  TextStreamPart,
  ToolSet,
} from "ai";
import { getCodingModel, type ModelCost, NO_USAGE } from "newcode-ai";
import { createUsageMeter } from "./usage-meter";

const NO_CONTEXT = { tokens: 0, seenTokens: 0 };
const NO_LIMIT = { sessionCredits: () => 0, limitedBy: null };

function usage(input: number, output: number): LanguageModelUsage {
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

/** A model call that ran to its end. */
function finished(
  input: number,
  output: number,
  finishReason: FinishReason = "stop",
): TextStreamPart<ToolSet> {
  return {
    type: "finish-step",
    response: { id: "r", modelId: "m", timestamp: new Date(0), headers: {} },
    usage: usage(input, output),
    performance: {
      effectiveOutputTokensPerSecond: 0,
      outputTokensPerSecond: undefined,
      inputTokensPerSecond: undefined,
      effectiveTotalTokensPerSecond: 0,
      stepTimeMs: 0,
      responseTimeMs: 0,
      toolExecutionMs: {},
      timeToFirstOutputMs: undefined,
    },
    finishReason,
    rawFinishReason: "end_turn",
    providerMetadata: undefined,
  };
}

test("adds each call to the reply and the session, and reports the last call's size", () => {
  // The reply's earlier round-trips used $0.50.
  const sessionCosts: ModelCost[] = [];
  const meter = createUsageMeter({
    model: getCodingModel("claude-haiku-5-5"),
    previousUsage: {
      ...NO_USAGE,
      inputTokens: 400_000,
      outputTokens: 20_000,
      costUsd: 0.5,
    },
    limitedBy: null,
    sessionCredits: (request) => {
      sessionCosts.push(request);
      return 7;
    },
    compactionId: "c1",
    context: NO_CONTEXT,
  });

  // 10,000 × $0.10/M + 1,000 × $0.50/M = $0.0015.
  meter.track(finished(10_000, 1_000));
  // 12,000 × $0.10/M + 2,000 × $0.50/M = $0.0022.
  const metadata = meter.track(finished(12_000, 2_000));
  if (metadata === undefined) {
    throw new Error("a finished call reports metadata");
  }

  expect(metadata.contextTokens).toBe(14_000);
  expect(metadata.usage.inputTokens).toBe(422_000);
  expect(metadata.usage.outputTokens).toBe(23_000);
  expect(metadata.usage.costUsd).toBeCloseTo(0.5037, 10);
  // The session is asked about this request's calls, all of them so far.
  expect(metadata.sessionCredits).toBe(7);
  expect(sessionCosts.map(({ modelId }) => modelId)).toEqual([
    "claude-haiku-5-5",
    "claude-haiku-5-5",
  ]);
  expect(sessionCosts[1]?.costUsd).toBeCloseTo(0.0037, 10);
  expect(metadata.compactionId).toBe("c1");
  // Only this request's share is added to the session's stored total.
  expect(meter.requestUsage().costUsd).toBeCloseTo(0.0037, 10);
  expect(meter.messageUsage()).toEqual(metadata.usage);
});

test("a request that never reached the model leaves the totals alone", () => {
  const meter = createUsageMeter({
    model: getCodingModel("claude-haiku-5-5"),
    previousUsage: NO_USAGE,
    ...NO_LIMIT,
    compactionId: null,
    context: NO_CONTEXT,
  });

  expect(meter.requestUsage().costUsd).toBe(0);
  expect(meter.messageUsage()).toEqual(NO_USAGE);
});

test.each([
  { limitedBy: "balance", cutOffBy: "balance" },
  { limitedBy: "budget", cutOffBy: "budget" },
  { limitedBy: null, cutOffBy: "model_limit" },
] as const)(
  "a reply that hits its limit says whose it was: $cutOffBy",
  (example) => {
    const meter = createUsageMeter({
      model: getCodingModel("claude-sonnet-5-5"),
      previousUsage: NO_USAGE,
      sessionCredits: () => 0,
      limitedBy: example.limitedBy,
      compactionId: null,
      context: NO_CONTEXT,
    });

    expect(meter.track(finished(10, 10))?.cutOffBy).toBeUndefined();
    expect(meter.track(finished(10, 10, "length"))?.cutOffBy).toBe(
      example.cutOffBy,
    );
  },
);

describe("interruptedUsage", () => {
  function meter() {
    return createUsageMeter({
      model: getCodingModel("claude-sonnet-5-5"),
      previousUsage: NO_USAGE,
      ...NO_LIMIT,
      compactionId: null,
      context: { tokens: 50_000, seenTokens: 40_000 },
    });
  }

  test("prices a call cut off midway: what was sent before as cached", () => {
    const usageMeter = meter();
    usageMeter.track({ type: "text-start", id: "t" });
    usageMeter.track({ type: "text-delta", id: "t", text: "x".repeat(4_000) });

    // 10,000 × $2/M + 40,000 × $0.10/M + 1,000 × $10/M
    // = $0.02 + $0.004 + $0.01 = $0.034
    expect(usageMeter.interruptedUsage()).toEqual({
      inputTokens: 50_000,
      cachedInputTokens: 40_000,
      cacheWriteTokens: 0,
      outputTokens: 1_000,
      reasoningTokens: 0,
      costUsd: 0.034,
    });
    // An estimate never counts as measured.
    expect(usageMeter.requestUsage()).toEqual(NO_USAGE);
  });

  test("is null when the provider never answered, or the call finished", () => {
    const usageMeter = meter();
    usageMeter.track({ type: "start" });
    usageMeter.track({ type: "abort" });
    expect(usageMeter.interruptedUsage()).toBeNull();

    usageMeter.track({ type: "text-start", id: "t" });
    usageMeter.track(finished(1_000, 10));
    expect(usageMeter.interruptedUsage()).toBeNull();
  });
});
