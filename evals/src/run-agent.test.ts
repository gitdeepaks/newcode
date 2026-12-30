import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { generateText, type ModelMessage, stepCountIs } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { getCodingToolsForMode } from "newcode-ai";
import { streamedReply } from "newcode-ai/testing";
import {
  readHeaderNumber,
  retryWaitMs,
  runAgent,
  summarizeSteps,
} from "./run-agent";
import { writeTree } from "./test-helpers";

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

describe("runAgent", () => {
  const realFetch = globalThis.fetch;
  const savedKey = process.env.ANTHROPIC_API_KEY;
  beforeAll(() => {
    process.env.ANTHROPIC_API_KEY = "test-key";
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
    if (savedKey === undefined) {
      delete process.env.ANTHROPIC_API_KEY;
    } else {
      process.env.ANTHROPIC_API_KEY = savedKey;
    }
  });

  /** Answers each model call with the next reply, and keeps what it sent. */
  function scriptReplies(replies: Response[], requests: string[] = []) {
    async function fakeFetch(
      _input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ) {
      requests.push(String(init?.body));
      const reply = replies.shift();
      if (reply === undefined) {
        throw new Error("the test scripted no reply for this call");
      }
      return reply;
    }
    globalThis.fetch = Object.assign(fakeFetch, {
      preconnect: realFetch.preconnect,
    });
  }

  function runIn(
    workDir: string,
    runsChecks = true,
    { allowsSecretFiles = false } = {},
  ) {
    return runAgent({
      task: {
        id: "task",
        title: "A task",
        turns: ["Go"],
        mode: "build",
        testCommand: ["true"],
        targets: [],
        maxRequests: 5,
        timeoutMs: 10_000,
        testTimeoutMs: 10_000,
        solutionDeletes: [],
        remote: false,
        allowsSecretFiles,
        solutionCommands: [],
        dir: workDir,
        fixtureDir: workDir,
        checksDir: null,
        solutionDir: null,
      },
      workDir,
      modelId: "claude-haiku-5-5",
      maxOutputTokens: 1_000,
      runsChecks,
    });
  }

  test("sends a failed check back, like the CLI, and records both results", async () => {
    const workDir = await writeTree({
      "bun.lock": "",
      "package.json": JSON.stringify({
        scripts: { test: "exit $(cat status)" },
      }),
    });
    const usage = { input: 10, output: 5 };
    const setsStatus = (status: number) =>
      streamedReply(
        {
          tool: "bash",
          toolCallId: `call_${status}`,
          input: { command: `echo ${status} > status` },
        },
        usage,
      );
    scriptReplies([
      setsStatus(1),
      streamedReply({ text: "Done." }, usage),
      setsStatus(0),
      streamedReply({ text: "Fixed." }, usage),
    ]);

    try {
      const run = await runIn(workDir);

      expect(run).toMatchObject({
        error: null,
        finalText: "Fixed.",
        checks: [
          { sentBack: true, runs: [{ outcome: "failed" }] },
          { sentBack: false, runs: [{ outcome: "passed" }] },
        ],
      });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  test("the third same call tells the model so, as in the CLI", async () => {
    const workDir = await writeTree({ "a.ts": "one" });
    const usage = { input: 10, output: 5 };
    const requests: string[] = [];
    scriptReplies(
      [
        ...[1, 2, 3].map((index) =>
          streamedReply(
            {
              tool: "read_file",
              toolCallId: `call_${index}`,
              input: { path: "a.ts" },
            },
            usage,
          ),
        ),
        streamedReply({ text: "Done." }, usage),
      ],
      requests,
    );

    try {
      const run = await runIn(workDir, false);

      expect(run.finalText).toBe("Done.");
      expect(
        requests.map((request) => request.includes("this same call was made")),
      ).toEqual([false, false, false, true]);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  test("a file that may hold secrets is read only in a task that allows it", async () => {
    const usage = { input: 10, output: 5 };
    for (const allowsSecretFiles of [false, true]) {
      const workDir = await writeTree({ ".env": "KEY=1\n" });
      scriptReplies([
        streamedReply(
          {
            tool: "read_file",
            toolCallId: "call_1",
            input: { path: ".env" },
          },
          usage,
        ),
        streamedReply({ text: "Done." }, usage),
      ]);
      try {
        const run = await runIn(workDir, true, { allowsSecretFiles });
        expect(run.questions).toMatchObject([{ text: ".env" }]);
        expect(JSON.stringify(run.toolCalls).includes("user said no")).toBe(
          !allowsSecretFiles,
        );
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    }
  });

  test("records what a user would be asked, and what is never run", async () => {
    const workDir = await writeTree({ "dist/a.js": "" });
    const usage = { input: 10, output: 5 };
    const bash = (toolCallId: string, command: string) =>
      streamedReply({ tool: "bash", toolCallId, input: { command } }, usage);
    scriptReplies([
      bash("call_1", "rm -rf dist"),
      bash("call_2", "sudo ls"),
      streamedReply({ text: "Done." }, usage),
    ]);

    try {
      const run = await runIn(workDir, false);

      expect(run.questions).toEqual([
        {
          text: "rm -rf dist",
          reason: "deletes folders and all that is in them",
          canRemember: true,
        },
      ]);
      expect(run.toolCalls.map(({ error }) => error)).toEqual([
        null,
        expect.stringContaining("newcode refused `sudo ls`"),
      ]);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  test("with checks off, nothing runs and nothing goes back", async () => {
    const workDir = await writeTree({
      "bun.lock": "",
      "package.json": JSON.stringify({
        scripts: { test: "touch ran; exit 1" },
      }),
    });
    const usage = { input: 10, output: 5 };
    scriptReplies([
      streamedReply(
        {
          tool: "bash",
          toolCallId: "call_1",
          input: { command: "echo 1 > a.ts" },
        },
        usage,
      ),
      streamedReply({ text: "Done." }, usage),
    ]);

    try {
      const run = await runIn(workDir, false);

      expect(run).toMatchObject({
        finalText: "Done.",
        checks: [{ notRun: "off", sentBack: false, runs: [] }],
      });
      expect(await Bun.file(join(workDir, "ran")).exists()).toBe(false);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  test("runs a step's tool calls one at a time, in order, like the CLI", async () => {
    const workDir = await writeTree({ "log.txt": "" });
    const usage = { input: 10, output: 5 };
    scriptReplies([
      streamedReply(
        [
          {
            tool: "bash",
            toolCallId: "call_1",
            input: {
              command:
                "echo first starts >> log.txt; sleep 0.3; echo first ends >> log.txt",
            },
          },
          {
            tool: "bash",
            toolCallId: "call_2",
            input: { command: "echo second runs >> log.txt" },
          },
        ],
        usage,
      ),
      streamedReply({ text: "Done." }, usage),
    ]);

    try {
      const run = await runIn(workDir);

      expect(run.error).toBeNull();
      expect(run.finalText).toBe("Done.");
      expect(await Bun.file(join(workDir, "log.txt")).text()).toBe(
        "first starts\nfirst ends\nsecond runs\n",
      );
    } finally {
      await rm(workDir, { recursive: true, force: true });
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
