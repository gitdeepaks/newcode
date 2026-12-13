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

// The AI SDK happens to wait for each `onToolCall` before it reads the next
// call. Tools rely on that: an edit and the test run after it can come in one
// step. This runs the real screen, so it fails if either side stops waiting.
test("a step's tool calls run one at a time, in order", async () => {
  const chatRequests: string[] = [];
  const server = Bun.serve({
    port: 0,
    routes: {
      "/sessions/:id/messages": () => Response.json({ messages: [] }),
      "/chat/:id": {
        POST: async (request) => {
          chatRequests.push(await request.text());
          return chatRequests.length === 1
            ? streamChunks([
                { type: "start", messageId: "reply" },
                { type: "start-step" },
                bashCall(
                  "call_1",
                  "echo first starts >> log.txt; sleep 0.3; echo first ends >> log.txt",
                ),
                bashCall("call_2", "echo second runs >> log.txt"),
                { type: "finish-step" },
                { type: "finish" },
              ])
            : streamChunks([
                { type: "start", messageId: "reply" },
                { type: "start-step" },
                { type: "text-start", id: "text" },
                { type: "text-delta", id: "text", delta: "Both are done" },
                { type: "text-end", id: "text" },
                { type: "finish-step" },
                { type: "finish" },
              ]);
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
          HOME: sandbox,
          XDG_CONFIG_HOME: sandbox,
          SERVER_URL: server.url.origin,
          PROMPT: "Go",
          UNTIL: "Both are done",
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [screen, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(`${screen}${stderr}`).toContain("Both are done");
    expect(chatRequests).toHaveLength(2);
    expect(await Bun.file(join(workspace, "log.txt")).text()).toBe(
      "first starts\nfirst ends\nsecond runs\n",
    );
  } finally {
    await server.stop(true);
  }
}, 30_000);
