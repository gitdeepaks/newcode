import { describe, expect, test } from "bun:test";
import { getCodingModel } from "newcode-ai";
import type { TaskResult } from "./evaluate";
import {
  costUsd,
  formatDuration,
  formatRunReport,
  summarizeModelRun,
  totalUsage,
} from "./report";
import type { RequestRecord } from "./run-agent";

function record(overrides: Partial<RequestRecord> = {}): RequestRecord {
  return {
    request: 1,
    step: 1,
    attempt: 1,
    outcome: "ok",
    finishReason: "tool-calls",
    inputTokens: 1_000,
    uncachedInputTokens: 1_000,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 100,
    inputTokensRemaining: 29_000,
    outputTokensRemaining: 7_900,
    retryAfterSeconds: null,
    durationMs: 1_500,
    ...overrides,
  };
}

function taskResult(
  taskId: string,
  passed: boolean,
  requests: RequestRecord[],
): TaskResult {
  return {
    taskId,
    passed,
    finalText: "done",
    error: null,
    requests,
    toolCalls: [
      { request: 1, step: 1, name: "read_file", input: "{}", error: null },
      {
        request: 1,
        step: 1,
        name: "edit_file",
        input: "{}",
        error: "no match",
      },
    ],
    compactions: [],
    checks: [],
    questions: [],
    editCases: [],
    wallTimeMs: 10_000,
    score: {
      passed,
      exitCode: passed ? 0 : 1,
      timedOut: false,
      durationMs: 300,
      outputTail: "",
    },
  };
}

/** What Sonnet 4.6 cost when the D1.5 results were recorded. */
const SONNET_4_6_PRICING = {
  inputUsdPerMillionTokens: 3,
  cachedInputUsdPerMillionTokens: 0.3,
  cacheWriteUsdPerMillionTokens: 3.75,
  outputUsdPerMillionTokens: 15,
};

describe("costUsd", () => {
  test("Sonnet: 200k uncached input and 10k output cost $0.50", () => {
    // 200,000 × $2/M = $0.40, plus 10,000 × $10/M = $0.10.
    const cost = costUsd(getCodingModel("claude-sonnet-5-5").pricing, {
      inputTokens: 200_000,
      uncachedInputTokens: 200_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 10_000,
    });
    expect(cost).toBeCloseTo(0.5, 10);
  });

  test("Sonnet prices cache reads at $0.10/M and cache writes at $2.50/M", () => {
    // Uncached:      100,000 × $2.00/M  = $0.200
    // Cache reads: 1,000,000 × $0.10/M  = $0.100
    // Cache writes:   20,000 × $2.50/M  = $0.050
    // Output:         10,000 × $10.00/M = $0.100
    // Total                             = $0.450
    const cost = costUsd(getCodingModel("claude-sonnet-5-5").pricing, {
      inputTokens: 1_120_000,
      uncachedInputTokens: 100_000,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 20_000,
      outputTokens: 10_000,
    });
    expect(cost).toBeCloseTo(0.45, 10);
  });

  test("the D1.5 Sonnet 1,024 row costs $0.79, not the $1.40 first reported", () => {
    // From docs/results.md (commit 74cc4fc): input 382,591, uncached
    // 149,824, output 17,472; per-request cache reads sum to 230,670, so
    // cache writes are 382,591 − 149,824 − 230,670 = 2,097.
    // Uncached:     149,824 × $3.00/M  = $0.449472
    // Cache reads:  230,670 × $0.30/M  = $0.069201
    // Cache writes:   2,097 × $3.75/M  = $0.00786375
    // Output:        17,472 × $15.00/M = $0.262080
    // Total                            = $0.78861675
    const cost = costUsd(SONNET_4_6_PRICING, {
      inputTokens: 382_591,
      uncachedInputTokens: 149_824,
      cacheReadTokens: 230_670,
      cacheWriteTokens: 2_097,
      outputTokens: 17_472,
    });
    expect(cost).toBeCloseTo(0.78861675, 10);
  });

  test("GPT-6 Luna bills cache reads at its cached rate", () => {
    // 0.1M × $0.10 + 0.1M × $0.01 + 0.05M × $0.50 = $0.01 + $0.001 + $0.025.
    const cost = costUsd(getCodingModel("gpt-6-luna").pricing, {
      inputTokens: 200_000,
      uncachedInputTokens: 100_000,
      cacheReadTokens: 100_000,
      cacheWriteTokens: 0,
      outputTokens: 50_000,
    });
    expect(cost).toBeCloseTo(0.036, 10);
  });

  test("a model with no cache prices bills cache reads and writes at the input rate", () => {
    // (1M reads + 0.5M writes) × $2/M input = $3.
    const cost = costUsd(
      { inputUsdPerMillionTokens: 2, outputUsdPerMillionTokens: 10 },
      {
        inputTokens: 1_500_000,
        uncachedInputTokens: 0,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 500_000,
        outputTokens: 0,
      },
    );
    expect(cost).toBeCloseTo(3, 10);
  });
});

describe("totalUsage", () => {
  test("sums cache writes, skips unreported counts and treats a missing breakdown as uncached", () => {
    const totals = totalUsage([
      record({
        inputTokens: 1_040,
        cacheReadTokens: 0,
        cacheWriteTokens: 40,
      }),
      record({
        inputTokens: 500,
        uncachedInputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        outputTokens: null,
      }),
      record({
        step: null,
        outcome: "rate_limited",
        finishReason: null,
        inputTokens: null,
        uncachedInputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        outputTokens: null,
      }),
    ]);

    expect(totals).toEqual({
      inputTokens: 1_540,
      uncachedInputTokens: 1_500,
      cacheReadTokens: 0,
      cacheWriteTokens: 40,
      outputTokens: 100,
    });
  });
});

describe("summarizeModelRun", () => {
  test("counts passes, 429s and length stops across tasks", () => {
    const summary = summarizeModelRun({
      modelId: "claude-sonnet-5-5",
      checks: "on",
      pricing: getCodingModel("claude-sonnet-5-5").pricing,
      maxOutputTokens: 1_024,
      tasks: [
        taskResult("a", true, [
          record(),
          record({ request: 2, finishReason: "length" }),
        ]),
        taskResult("b", false, [
          record({
            step: null,
            outcome: "rate_limited",
            finishReason: null,
            inputTokens: null,
            uncachedInputTokens: null,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            outputTokens: null,
            retryAfterSeconds: 12,
          }),
          record({ attempt: 2 }),
        ]),
      ],
    });

    expect(summary).toMatchObject({
      passed: 1,
      total: 2,
      rateLimited: 1,
      lengthStops: 1,
      wallTimeMs: 20_000,
      usage: {
        inputTokens: 3_000,
        uncachedInputTokens: 3_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 300,
      },
    });
    // 3,000 × $2/M + 300 × $10/M = $0.006 + $0.003.
    expect(summary.costUsd).toBeCloseTo(0.009, 10);
  });
});

test("prices each request by itself, so short ones never add up to a long one", () => {
  // Two 60,000-token Haiku requests: 120,000 × $0.10/M, not 5x for 120k.
  const request = record({
    inputTokens: 60_000,
    uncachedInputTokens: 60_000,
    outputTokens: 0,
  });
  const summary = summarizeModelRun({
    modelId: "claude-haiku-5-5",
    checks: "on",
    pricing: getCodingModel("claude-haiku-5-5").pricing,
    maxOutputTokens: 1_024,
    tasks: [taskResult("a", true, [request, request])],
  });

  expect(summary.costUsd).toBeCloseTo(0.012, 10);
});

describe("formatRunReport", () => {
  test("writes the summary row and the per-request rows", () => {
    const section = formatRunReport({
      date: "2026-12-10",
      commit: "abc1234",
      command: "bun run eval --model claude-sonnet-5-5",
      runs: [
        {
          modelId: "claude-sonnet-5-5",
          checks: "on",
          pricing: getCodingModel("claude-sonnet-5-5").pricing,
          maxOutputTokens: 1_024,
          tasks: [taskResult("long-file", false, [record()])],
        },
      ],
    });

    expect(section).toStartWith("## 2026-12-10 · `abc1234`\n");
    expect(section).toContain(
      "| claude-sonnet-5-5 | on | 1,024 | 0/1 (0%) | 1,000 | 1,000 | 100 | $0.00 | 10.0s | 0 | 0 |",
    );
    expect(section).toContain(
      "| long-file | no | 1 (1) | 2 (1) | 0 (0) | - | 0 | 10.0s |  |",
    );
    expect(section).toContain(
      "| long-file | 1 | 1 | 1 | ok | tool-calls | 1,000 | 1,000 | 0 | 0 | 100 | 29,000 | 7,900 | 1.5s | read_file, edit_file ✗ |",
    );
  });

  test("compares settings per task when tasks ran several times", () => {
    const sentBack: TaskResult["checks"][number] = {
      runs: [],
      missing: [],
      notRun: null,
      mayHaveMissed: false,
      sentBack: true,
      sessionCredits: null,
    };
    const base = {
      modelId: "claude-sonnet-5-5",
      pricing: getCodingModel("claude-sonnet-5-5").pricing,
      maxOutputTokens: 1_024,
    } as const;
    const section = formatRunReport({
      date: "2026-12-13",
      commit: "abc1234",
      command: "bun run eval --checks on --checks off --runs 2",
      runs: [
        {
          ...base,
          checks: "on",
          tasks: [
            {
              ...taskResult("a", true, [record()]),
              checks: [sentBack, { ...sentBack, sentBack: false }],
            },
            { ...taskResult("a", false, [record()]), checks: [sentBack] },
          ],
        },
        {
          ...base,
          checks: "off",
          tasks: [
            taskResult("a", false, [record()]),
            taskResult("a", false, [record()]),
          ],
        },
      ],
    });

    expect(section).toContain(
      "| a | claude-sonnet-5-5 | on | 1/2 (50%) | 2 | 1 | $0.0030 | 10.0s |",
    );
    expect(section).toContain(
      "| a | claude-sonnet-5-5 | off | 0/2 (0%) | - | - | $0.0030 | 10.0s |",
    );
    expect(section).not.toContain("| Request |");
  });
});

describe("formatDuration", () => {
  test("uses seconds under a minute and minutes above", () => {
    expect(formatDuration(1_250)).toBe("1.3s");
    expect(formatDuration(59_900)).toBe("59.9s");
    expect(formatDuration(252_000)).toBe("4m 12s");
  });
});
