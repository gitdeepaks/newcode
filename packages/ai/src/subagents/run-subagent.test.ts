import { expect, test } from "bun:test";
import type { UIMessage } from "ai";
import {
  type ChatReply,
  call,
  refuses,
  replies,
  scriptedChat,
  streamOf,
  text,
} from "../testing/fake-chat";
import { runSubagent } from "./run-subagent";

/** Says something, then nothing until it is stopped. */
const hangsAfter =
  (said: string): ChatReply =>
  (signal) =>
    new ReadableStream({
      start(controller) {
        controller.enqueue({ type: "start", messageId: "r1" });
        controller.enqueue({ type: "start-step" });
        for (const chunk of text(said)) {
          controller.enqueue(chunk);
        }
        signal?.addEventListener("abort", () =>
          controller.error(new DOMException("Aborted", "AbortError")),
        );
      },
    });

async function run(
  script: ChatReply[],
  {
    runTool = async () => ({ paths: ["a.ts"], truncated: false }),
    signal,
  }: {
    runTool?: (name: string, input: unknown) => Promise<unknown>;
    signal?: AbortSignal;
  } = {},
) {
  const { transport, requests } = scriptedChat(script);
  const shown: UIMessage[][] = [];
  const result = await runSubagent({
    agent: "explore",
    sessionId: "child",
    prompt: "Find it",
    transport,
    runTool,
    signal,
    onProgress: (messages) => shown.push([...messages]),
  });
  return { result, requests, shown };
}

test("runs its tools and goes on until it reports", async () => {
  const ran: unknown[] = [];
  const { result, requests, shown } = await run(
    [
      replies([
        ...text("I'll look."),
        call("c1", "glob", { pattern: "*.ts" }),
        call("c2", "read_file", { path: "gone.ts" }),
      ]),
      replies(text("It is in a.ts:1.")),
    ],
    {
      runTool: async (name, input) => {
        ran.push([name, input]);
        if (name === "read_file") {
          throw new Error("No such file");
        }
        return { paths: ["a.ts"], truncated: false };
      },
    },
  );

  expect(result).toEqual({
    agent: "explore",
    sessionId: "child",
    outcome: "completed",
    // Only the report, not what it said on the way.
    text: "It is in a.ts:1.",
    cut: false,
  });
  expect(ran).toEqual([
    ["glob", { pattern: "*.ts" }],
    ["read_file", { path: "gone.ts" }],
  ]);
  expect(requests[0]).toMatchObject([
    { role: "user", parts: [{ type: "text", text: "Find it" }] },
  ]);
  // The same prompt again, and the reply so far with its results.
  expect(requests[1]?.[0]).toEqual(requests[0]?.[0]);
  expect(requests[1]?.[1]).toMatchObject({
    id: "r1",
    parts: [
      { type: "step-start" },
      { type: "text" },
      { state: "output-available", output: { paths: ["a.ts"] } },
      { state: "output-error", errorText: "No such file" },
    ],
  });
  expect(shown.at(-1)).toMatchObject([{ role: "user" }, { id: "r1" }]);
});

test("a last request ends it as over its limit, with its report", async () => {
  const { result } = await run([
    replies(text("Half of it."), { isLastRequest: true }),
  ]);

  expect(result).toMatchObject({
    outcome: "request_limit",
    text: "Half of it.",
  });
});

const soFar = replies([...text("Found one."), call("c1", "glob", {})]);

test.each([
  [
    "out_of_credits",
    refuses({
      kind: "insufficient_credits",
      requiredCredits: 2,
      remainingCredits: 0,
      message: "Insufficient credits",
    }),
  ],
  [
    "over_budget",
    refuses({
      kind: "budget_exceeded",
      budgetCredits: 5,
      spentCredits: 5,
      message: "Session budget reached",
    }),
  ],
] as const)(
  "a refusal ends it as %s, with what it had",
  async (outcome, end) => {
    const { result } = await run([soFar, end]);

    expect(result).toMatchObject({ outcome, text: "Found one.", cut: false });
    expect(result.reason).toBeUndefined();
  },
);

test.each([
  ["balance", "out_of_credits"],
  ["budget", "over_budget"],
  ["model_limit", "failed"],
] as const)(
  "a reply cut off by the %s ends it as %s",
  async (cutOffBy, outcome) => {
    const ran: string[] = [];
    const { result } = await run(
      [replies([...text("It is"), call("c1", "glob", {})], { cutOffBy })],
      {
        runTool: async (name) => {
          ran.push(name);
          return {};
        },
      },
    );

    expect(result).toMatchObject({ outcome, text: "It is" });
    expect(ran).toEqual([]);
  },
);

test("a failure is said in plain words, without the provider's own", async () => {
  for (const [end, reason] of [
    [
      refuses({ kind: "overloaded", message: "upstream 529 req_abc" }),
      "The model provider is busy or failing.",
    ],
    [
      refuses("<html>502 at 10.0.0.7</html>"),
      "The request to the server failed.",
    ],
    [
      () =>
        streamOf([
          { type: "start", messageId: "r1" },
          {
            type: "error",
            errorText: JSON.stringify({ kind: "timeout", message: "x" }),
          },
        ]),
      "The model provider stopped responding.",
    ],
    [
      () =>
        streamOf([{ type: "start", messageId: "r1" }, { type: "start-step" }]),
      "The connection to the server was lost.",
    ],
    [
      () =>
        streamOf([
          { type: "start", messageId: "r1" },
          { type: "finish", finishReason: "content-filter" },
        ]),
      "The model declined to answer.",
    ],
  ] as const) {
    const { result } = await run([soFar, end]);

    expect(result).toMatchObject({ outcome: "failed", reason });
    expect(result.text).toBe("Found one.");
  }
});

test("stopped while it writes, it gives what it had", async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 20);

  const { result } = await run([soFar, hangsAfter("And ano")], {
    signal: stop.signal,
  });

  expect(result).toMatchObject({
    outcome: "stopped",
    text: "Found one.\n\nAnd ano",
  });
});

test("stopped while a tool runs, it runs no other and asks for nothing more", async () => {
  const stop = new AbortController();
  const ran: string[] = [];

  const { result, requests } = await run(
    [replies([call("c1", "glob", {}), call("c2", "grep", {})])],
    {
      signal: stop.signal,
      runTool: async (name) => {
        ran.push(name);
        stop.abort();
        return {};
      },
    },
  );

  expect(result).toMatchObject({ outcome: "stopped", text: "" });
  expect(ran).toEqual(["glob"]);
  expect(requests).toHaveLength(1);
});

test("a long report loses its end, and unfinished text its start", async () => {
  const long = `START${"x".repeat(9_000)}END`;

  const report = (await run([replies(text(long))])).result;
  expect(report.cut).toBe(true);
  expect(report.text).toHaveLength(8_000);
  expect(report.text).toStartWith("START");

  const unfinished = (
    await run([replies([...text(long), call("c1", "glob", {})]), refuses("x")])
  ).result;
  expect(unfinished.cut).toBe(true);
  expect(unfinished.text).toHaveLength(8_000);
  expect(unfinished.text).toEndWith("END");
});

test("a call keeps what its provider said about it", async () => {
  const providerMetadata = { openai: { itemId: "fc_1" } };
  const { requests } = await run([
    replies([{ ...call("c1", "glob", { pattern: "*" }), providerMetadata }]),
    replies(text("Done")),
  ]);

  // As the AI SDK keeps it for the parent. The server doesn't send it on.
  expect(requests[1]?.at(-1)?.parts).toContainEqual(
    expect.objectContaining({
      toolCallId: "c1",
      state: "output-available",
      callProviderMetadata: providerMetadata,
    }),
  );
});
