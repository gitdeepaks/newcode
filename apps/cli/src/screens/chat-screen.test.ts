import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  type UIMessageChunk,
} from "ai";
import { NO_USAGE } from "newcode-ai";

let sandbox: string;
let workspace: string;

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), "newcode-chat-")));
  workspace = join(sandbox, "repo");
  await mkdir(workspace);
});
afterEach(() => rm(sandbox, { recursive: true, force: true }));

function streamChunks(chunks: UIMessageChunk[]): Response {
  return createUIMessageStreamResponse({
    stream: createUIMessageStream({
      execute: ({ writer }) => {
        for (const chunk of chunks) {
          writer.write(chunk);
        }
      },
    }),
  });
}

function bashCall(toolCallId: string, command: string): UIMessageChunk {
  return {
    type: "tool-input-available",
    toolCallId,
    toolName: "bash",
    input: { command },
  };
}

// One turn's replies have one id, because each request continues the last.
function says(text: string, messageId = "reply"): UIMessageChunk[] {
  return [
    { type: "start", messageId },
    { type: "start-step" },
    { type: "text-start", id: "text" },
    { type: "text-delta", id: "text", delta: text },
    { type: "text-end", id: "text" },
    { type: "finish-step" },
    { type: "finish" },
  ];
}

function calls(...toolCalls: UIMessageChunk[]): UIMessageChunk[] {
  return [
    { type: "start", messageId: "reply" },
    { type: "start-step" },
    ...toolCalls,
    { type: "finish-step" },
    { type: "finish" },
  ];
}

type Step = {
  until: string;
  input?: string;
  keys?: ("up" | "down" | "enter" | "escape")[];
  quit?: boolean;
};

/**
 * Runs the real app in `workspace` against a server that answers with
 * `replies`, in order. See `testing/render-session.tsx` for the steps.
 */
async function runSession({
  replies,
  prompt,
  steps,
}: {
  replies: (UIMessageChunk[] | Response | (() => Promise<UIMessageChunk[]>))[];
  prompt: string;
  steps: Step[];
}): Promise<{
  output: string;
  exitCode: number;
  chatRequests: string[];
  storedChecks: { messageId: string; checks: unknown }[];
}> {
  const chatRequests: string[] = [];
  const storedChecks: { messageId: string; checks: unknown }[] = [];
  const server = Bun.serve({
    port: 0,
    routes: {
      "/sessions/:id/messages": () => Response.json({ messages: [] }),
      "/sessions/:id/budget": {
        PUT: async (request) =>
          Response.json({ ...(await request.json()), spentCredits: 5 }),
      },
      "/sessions/:id/messages/:messageId/checks": {
        POST: async (request) => {
          storedChecks.push({
            messageId: request.params.messageId,
            checks: await request.json(),
          });
          return Response.json({ stored: true });
        },
      },
      "/chat/:id": {
        POST: async (request) => {
          chatRequests.push(await request.text());
          const reply = replies.shift();
          if (reply === undefined) {
            return new Response("No reply left", { status: 500 });
          }
          if (reply instanceof Response) {
            return reply;
          }
          return streamChunks(Array.isArray(reply) ? reply : await reply());
        },
      },
    },
    fetch: () => new Response("Not found", { status: 404 }),
  });
  try {
    const proc = Bun.spawn(
      [
        process.execPath,
        resolve(import.meta.dirname, "../testing/render-session.tsx"),
      ],
      {
        cwd: workspace,
        // Its own home, so it can't read or refresh anyone's sign-in.
        env: {
          PATH: process.env.PATH,
          HOME: join(sandbox, "home"),
          XDG_CONFIG_HOME: join(sandbox, "home"),
          XDG_DATA_HOME: join(sandbox, "data"),
          SERVER_URL: server.url.origin,
          SCRIPT: JSON.stringify({ prompt, steps }),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return {
      output: `${stdout}${stderr}`,
      exitCode,
      chatRequests,
      storedChecks,
    };
  } finally {
    await server.stop(true);
  }
}

// The AI SDK happens to wait for each `onToolCall` before it reads the next
// call. Tools, and undo, rely on that: an edit and the test run after it can
// come in one step. This runs the real screen, so it fails if either side
// stops waiting.
test("a step's tool calls run one at a time, in order", async () => {
  const { output, chatRequests } = await runSession({
    prompt: "Go",
    replies: [
      calls(
        bashCall(
          "call_1",
          "echo first starts >> log.txt; sleep 0.3; echo first ends >> log.txt",
        ),
        bashCall("call_2", "echo second runs >> log.txt"),
      ),
      says("Both are done"),
    ],
    steps: [{ until: "Both are done" }],
  });

  expect(output).toContain("Both are done");
  expect(chatRequests).toHaveLength(2);
  expect(await Bun.file(join(workspace, "log.txt")).text()).toBe(
    "first starts\nfirst ends\nsecond runs\n",
  );
}, 30_000);

test("/undo puts the turn's files back, says what it can't, and tells the model", async () => {
  await Bun.write(join(workspace, "kept.ts"), "original\n");
  await Bun.write(join(workspace, "gone.ts"), "gone\n");
  const { output, exitCode, chatRequests } = await runSession({
    prompt: "Change some files",
    replies: [
      calls(
        bashCall("call_1", "echo agent > kept.ts; rm gone.ts; echo x > new.ts"),
      ),
      says("Files changed"),
      says("Noted", "second reply"),
    ],
    steps: [
      { until: "Files changed", input: "/undo" },
      { until: "Undid 3 file changes", input: "What now?" },
      { until: "Noted" },
    ],
  });

  expect(output).toContain("Noted");
  expect(exitCode).toBe(0);
  expect(output).toContain("Put back: gone.ts, kept.ts");
  expect(output).toContain("Deleted: new.ts");
  expect(output.replace(/\s+/g, " ")).toContain("Undo restores files only");
  expect(output).toContain("3 file changes undone before");
  expect(await Bun.file(join(workspace, "kept.ts")).text()).toBe("original\n");
  expect(await Bun.file(join(workspace, "gone.ts")).text()).toBe("gone\n");
  expect(await Bun.file(join(workspace, "new.ts")).exists()).toBe(false);

  const { messages } = JSON.parse(chatRequests.at(-1) ?? "null");
  expect(messages.at(-1).parts).toEqual([
    {
      type: "data-undo",
      data: {
        restored: { paths: ["gone.ts", "kept.ts"], total: 2 },
        deleted: { paths: ["new.ts"], total: 1 },
        kept: { paths: [], total: 0 },
      },
    },
    { type: "text", text: "What now?" },
  ]);
}, 30_000);

test("/undo asks before it leaves out files the user changed since", async () => {
  await Bun.write(join(workspace, "a.ts"), "a\n");
  await Bun.write(join(workspace, "b.ts"), "b\n");
  const { output, exitCode } = await runSession({
    prompt: "Change some files",
    replies: [
      calls(bashCall("call_1", "echo agent | tee a.ts b.ts")),
      async () => {
        await Bun.write(join(workspace, "b.ts"), "user\n");
        return says("Files changed");
      },
    ],
    steps: [
      { until: "Files changed", input: "/undo" },
      { until: "Some files changed since", input: "" },
      { until: "Undid 1 file change" },
    ],
  });

  expect(output).toContain("Undid 1 file change");
  expect(exitCode).toBe(0);
  expect(output).toContain("Left alone: b.ts");
  expect(output).toContain("undo the other file");
  expect(await Bun.file(join(workspace, "a.ts")).text()).toBe("a\n");
  expect(await Bun.file(join(workspace, "b.ts")).text()).toBe("user\n");
}, 30_000);

const configFile = () => join(sandbox, "home", "newcode", "config.json");

/** A project whose test passes once `status` holds 0. */
async function projectWithTest(test = "echo testing; exit $(cat status)") {
  await Bun.write(join(workspace, "bun.lock"), "");
  await Bun.write(
    join(workspace, "package.json"),
    JSON.stringify({ scripts: { test } }),
  );
  return test;
}

/** As if the user had answered the question before. */
function answerBefore(checks: object) {
  return Bun.write(
    configFile(),
    JSON.stringify({ projects: { [workspace]: { checks } } }),
  );
}

const allowed = (script: string) => ({
  effect: "allow",
  commands: [{ command: "bun run test", folder: "", script }],
});

/** The frame the last step ended with, without line breaks. */
const flat = (output: string) => output.replace(/\s+/g, " ");

test("the first time it asks; Always runs the checks and is saved for the user", async () => {
  const script = await projectWithTest();
  const { output, exitCode, storedChecks, chatRequests } = await runSession({
    prompt: "Go",
    replies: [calls(bashCall("call_1", "echo 0 > status")), says("All done")],
    steps: [
      // An Enter meant for something else must not allow anything.
      { until: "Run these checks after edits?", keys: ["enter"] },
      { until: "Run these checks after edits?", keys: ["down", "enter"] },
      { until: "Checked: bun run test passed" },
    ],
  });

  expect(exitCode).toBe(0);
  expect(flat(output)).toContain(`bun run test → ${script}`);
  expect(flat(output)).toContain("No lint or typecheck command found.");
  expect(chatRequests).toHaveLength(2);
  expect(storedChecks).toMatchObject([
    { messageId: "reply", checks: { runs: [{ outcome: "passed" }] } },
  ]);
  expect(await Bun.file(configFile()).json()).toEqual({
    projects: { [workspace]: { checks: allowed(script) } },
  });
  expect(await Bun.file(join(workspace, "newcode.json")).exists()).toBe(false);
}, 30_000);

test("Never runs nothing, says so, and isn't asked again", async () => {
  await projectWithTest("touch ran");
  const { exitCode } = await runSession({
    prompt: "Go",
    replies: [
      calls(bashCall("call_1", "echo 1 > a.ts")),
      says("All done"),
      [
        { type: "start", messageId: "reply 2" },
        ...calls(bashCall("call_2", "echo 2 > a.ts")).slice(1),
      ],
      says("Done again", "reply 2"),
    ],
    steps: [
      { until: "Run these checks", keys: ["down", "down", "enter"] },
      { until: "Not checked: checks are off", input: "More" },
      { until: "Done again" },
    ],
  });

  expect(exitCode).toBe(0);
  expect(await Bun.file(configFile()).json()).toEqual({
    projects: { [workspace]: { checks: { effect: "deny" } } },
  });
  expect(await Bun.file(join(workspace, "ran")).exists()).toBe(false);
}, 30_000);

test("Esc is no answer, so nothing runs and nothing is saved", async () => {
  await projectWithTest("touch ran");
  const { exitCode } = await runSession({
    prompt: "Go",
    replies: [calls(bashCall("call_1", "echo 1 > a.ts")), says("All done")],
    steps: [
      { until: "Run these checks", keys: ["escape"] },
      { until: "you haven't allowed this project's checks yet" },
    ],
  });

  expect(exitCode).toBe(0);
  expect(await Bun.file(configFile()).exists()).toBe(false);
  expect(await Bun.file(join(workspace, "ran")).exists()).toBe(false);
}, 30_000);

test("a script that changed since is asked about again", async () => {
  await projectWithTest("true");
  await answerBefore(allowed("something else"));
  const { exitCode } = await runSession({
    prompt: "Go",
    replies: [calls(bashCall("call_1", "echo 1 > a.ts")), says("All done")],
    steps: [{ until: "Run these checks after edits?" }],
  });

  expect(exitCode).toBe(0);
}, 30_000);

test("a failure goes back to the model, and the final line tells the cost", async () => {
  await answerBefore(allowed(await projectWithTest()));
  const metadata = (sessionCredits: number) => ({
    usage: NO_USAGE,
    contextTokens: 10,
    sessionCredits,
    compactionId: null,
  });
  const withCredits = (
    reply: UIMessageChunk[],
    credits: number,
  ): UIMessageChunk[] => [
    ...reply.slice(0, -1),
    { type: "finish", messageMetadata: metadata(credits) },
  ];
  const { output, exitCode, chatRequests, storedChecks } = await runSession({
    prompt: "Go",
    replies: [
      calls(bashCall("call_1", "echo 1 > status")),
      withCredits(says("All done"), 5),
      calls(bashCall("call_2", "echo 0 > status")),
      withCredits(says("Really done"), 8),
    ],
    steps: [{ until: "1 fix round cost 3" }],
  });

  expect(exitCode).toBe(0);
  expect(flat(output)).toContain(
    "Check failed: bun run test failed (may have been failing before this turn). No lint or typecheck command found. Sent back to fix.",
  );
  expect(flat(output)).toContain(
    "✓ Checked: bun run test passed. No lint or typecheck command found. 1 fix round cost 3 credits.",
  );
  // One reply and one user message throughout: it is one turn.
  const sent = chatRequests.map((body) => JSON.parse(body));
  expect(sent).toHaveLength(4);
  expect(sent[2].messages).toHaveLength(2);
  expect(sent[2].messages.at(-1).parts.at(-1)).toMatchObject({
    type: "data-checks",
    data: { sentBack: true, sessionCredits: 5 },
  });
  expect(sent[0].runsChecks).toBe(true);
  expect(storedChecks).toMatchObject([
    { checks: { sentBack: true } },
    { checks: { sentBack: false } },
  ]);
}, 30_000);

test("Esc skips the checks, and the session goes on", async () => {
  await answerBefore(allowed(await projectWithTest("sleep 60")));
  const { exitCode } = await runSession({
    prompt: "Go",
    replies: [
      calls(bashCall("call_1", "echo 1 > a.ts")),
      says("All done"),
      says("Hello again", "reply 2"),
    ],
    steps: [
      { until: "Checking: bun run test", keys: ["escape"] },
      { until: "Not checked: bun run test skipped", input: "Hi" },
      { until: "Hello again" },
    ],
  });

  expect(exitCode).toBe(0);
}, 30_000);

test("quitting doesn't wait for the checks, or leave them running", async () => {
  const test = "sleep 4; touch late";
  await answerBefore(allowed(await projectWithTest(test)));
  const startedAt = Date.now();
  await runSession({
    prompt: "Go",
    replies: [calls(bashCall("call_1", "echo 1 > a.ts")), says("All done")],
    steps: [{ until: "Checking: bun run test", quit: true }],
  });
  expect(Date.now() - startedAt).toBeLessThan(15_000);

  await Bun.sleep(4_500);
  expect(await Bun.file(join(workspace, "late")).exists()).toBe(false);
}, 30_000);

test("a turn that changed nothing has no line", async () => {
  await answerBefore(allowed(await projectWithTest("touch ran")));
  const { output, exitCode } = await runSession({
    prompt: "Go",
    replies: [says("Just talking")],
    steps: [
      { until: "Just talking", input: "/undo" },
      { until: "Nothing to undo" },
    ],
  });

  expect(exitCode).toBe(0);
  expect(output).not.toMatch(/checked/i);
  expect(await Bun.file(join(workspace, "ran")).exists()).toBe(false);
}, 30_000);

test("a spent budget stops the fix round, and raising it starts it", async () => {
  await answerBefore(allowed(await projectWithTest()));
  const { output, exitCode, chatRequests } = await runSession({
    prompt: "Go",
    replies: [
      calls(bashCall("call_1", "echo 1 > status")),
      says("All done"),
      Response.json(
        {
          kind: "budget_exceeded",
          budgetCredits: 5,
          spentCredits: 5,
          message: "Budget reached",
        },
        { status: 402 },
      ),
      calls(bashCall("call_2", "echo 0 > status")),
      says("Really done"),
    ],
    steps: [
      { until: "failed check wasn't sent", keys: ["enter"] },
      { until: "✓ Checked: bun run test passed" },
    ],
  });

  expect(exitCode).toBe(0);
  expect(flat(output)).not.toContain("the turn ended with an error");
  expect(chatRequests).toHaveLength(5);
}, 30_000);

test("/undo also puts back what a check changed", async () => {
  await Bun.write(join(workspace, "snapshot"), "old\n");
  await answerBefore(allowed(await projectWithTest("echo updated > snapshot")));
  const { output, exitCode } = await runSession({
    prompt: "Go",
    replies: [calls(bashCall("call_1", "echo 1 > a.ts")), says("All done")],
    steps: [
      { until: "changed 1 file: snapshot", input: "/undo" },
      { until: "Undid 2 file changes" },
    ],
  });

  expect(exitCode).toBe(0);
  expect(flat(output)).toContain("bun run test changed 1 file: snapshot");
  expect(await Bun.file(join(workspace, "snapshot")).text()).toBe("old\n");
  expect(await Bun.file(join(workspace, "a.ts")).exists()).toBe(false);
}, 30_000);
