import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  type UIMessageChunk,
} from "ai";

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

/**
 * Runs the real app in `workspace` against a server that answers with
 * `replies`, in order. See `testing/render-session.tsx` for the steps.
 */
async function runSession({
  replies,
  prompt,
  steps,
}: {
  replies: (UIMessageChunk[] | (() => Promise<UIMessageChunk[]>))[];
  prompt: string;
  steps: { until: string; input?: string }[];
}): Promise<{ output: string; exitCode: number; chatRequests: string[] }> {
  const chatRequests: string[] = [];
  const server = Bun.serve({
    port: 0,
    routes: {
      "/sessions/:id/messages": () => Response.json({ messages: [] }),
      "/chat/:id": {
        POST: async (request) => {
          chatRequests.push(await request.text());
          const reply = replies.shift();
          return reply === undefined
            ? new Response("No reply left", { status: 500 })
            : streamChunks(Array.isArray(reply) ? reply : await reply());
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
    return { output: `${stdout}${stderr}`, exitCode, chatRequests };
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
