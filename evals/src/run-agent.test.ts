import { describe, expect, test } from "bun:test";
import { generateText, type ModelMessage, stepCountIs } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { getCodingToolsForMode } from "newcode-ai";
import { readHeaderNumber, retryWaitMs, summarizeSteps } from "./run-agent";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

/**
 * Replays the D1.5 failure: two `write_file` calls cut off by the output
 * limit (input has `path` but no `content`), then a valid `read_file`. The
 * SDK answers each invalid call itself, so its loop runs three steps inside
 * one `generateText` call.
 */
async function truncatedWritesThenRead(maxSteps = 10) {
  let call = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      call += 1;
      const truncated = call < 3;
      return {
        content: [
          {
            type: "tool-call",
            toolCallId: truncated ? `truncated-${call}` : "read-3",
            toolName: truncated ? "write_file" : "read_file",
            input: JSON.stringify({
              path: truncated ? "src/states.ts" : "src/types.ts",
            }),
          },
        ],
        finishReason: truncated
          ? { unified: "length", raw: "max_tokens" }
          : { unified: "tool-calls", raw: "tool_use" },
        usage,
        warnings: [],
      };
    },
  });
  return generateText({
    model,
    prompt: "write the file",
    tools: getCodingToolsForMode("build"),
    stopWhen: stepCountIs(maxSteps),
  });
}

function toolCallIds(messages: ModelMessage[]): string[] {
  return messages.flatMap((message) =>
    typeof message.content === "string"
      ? []
      : message.content.flatMap((part) =>
          "toolCallId" in part ? [`${message.role}:${part.toolCallId}`] : [],
        ),
  );
}

describe("summarizeSteps", () => {
  test("keeps every step's messages, not just the last step's", async () => {
    const result = await truncatedWritesThenRead();

    const summary = summarizeSteps(result.steps);

    // `result.response.messages` alone would hold only `assistant:read-3`.
    expect(toolCallIds(summary.messages)).toEqual([
      "assistant:truncated-1",
      "tool:truncated-1",
      "assistant:truncated-2",
      "tool:truncated-2",
      "assistant:read-3",
    ]);
  });

  test("leaves only the unanswered call pending", async () => {
    const result = await truncatedWritesThenRead();

    const summary = summarizeSteps(result.steps);

    expect(
      summary.pending.map(({ step, call }) => [step, call.toolCallId]),
    ).toEqual([[3, "read-3"]]);
  });

  test("says the last step called tools when the step limit cut the loop", async () => {
    // Two steps, both truncated writes the SDK answered: nothing is pending,
    // but the CLI would still send the next request.
    const result = await truncatedWritesThenRead(2);

    const summary = summarizeSteps(result.steps);

    expect(summary.pending).toEqual([]);
    expect(summary.lastStepCalledTools).toBe(true);
  });

  test("says the last step called no tools after a plain text reply", () => {
    const summary = summarizeSteps([
      {
        toolCalls: [],
        response: {
          messages: [{ role: "assistant", content: "All done." }],
        },
      },
    ]);

    expect(summary).toEqual({
      messages: [{ role: "assistant", content: "All done." }],
      answered: [],
      pending: [],
      lastStepCalledTools: false,
    });
  });

  test("reports the calls the SDK answered with its own error", async () => {
    const result = await truncatedWritesThenRead();

    const summary = summarizeSteps(result.steps);

    expect(
      summary.answered.map(({ step, call }) => [step, call.toolCallId]),
    ).toEqual([
      [1, "truncated-1"],
      [2, "truncated-2"],
    ]);
    for (const { error } of summary.answered) {
      expect(error).toContain("Invalid input for tool write_file");
    }
  });
});

describe("readHeaderNumber", () => {
  test("reads a numeric header", () => {
    expect(
      readHeaderNumber(
        { "anthropic-ratelimit-input-tokens-remaining": "28500" },
        "anthropic-ratelimit-input-tokens-remaining",
      ),
    ).toBe(28_500);
  });

  test("returns null for a missing or non-numeric header", () => {
    expect(readHeaderNumber({}, "retry-after")).toBeNull();
    expect(readHeaderNumber(undefined, "retry-after")).toBeNull();
    expect(
      readHeaderNumber(
        { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" },
        "retry-after",
      ),
    ).toBeNull();
  });
});

describe("retryWaitMs", () => {
  test("waits for retry-after, capped at two minutes", () => {
    expect(retryWaitMs(12)).toBe(12_000);
    expect(retryWaitMs(600)).toBe(120_000);
  });

  test("waits 30 seconds when there is no retry-after", () => {
    expect(retryWaitMs(null)).toBe(30_000);
  });
});
