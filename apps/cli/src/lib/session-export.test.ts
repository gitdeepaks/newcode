import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  link,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_USAGE } from "newcode-ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { exportSession, sessionMarkdown } from "./session-export";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "newcode-export-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const MESSAGES: CodingAgentUIMessage[] = [
  {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text: "Fix the login redirect\nIt loops." }],
  },
  {
    id: "a1",
    role: "assistant",
    metadata: {
      usage: NO_USAGE,
      contextTokens: 10,
      compactionId: null,
      mode: "build",
      modelId: "claude-sonnet-5-5",
    },
    parts: [
      { type: "reasoning", text: "Thinking it over", state: "done" },
      {
        type: "tool-read_file",
        toolCallId: "call_1",
        state: "output-available",
        input: { path: "src/login.ts" },
        output: { content: "secret body", totalLines: 40, truncated: false },
      },
      { type: "text", text: "Fixed: the redirect now checks the session." },
    ],
  },
];

const AT = {
  sessionId: "session-1",
  title: null,
  exportedAt: new Date("2026-12-22T09:00:00Z"),
};

test("Markdown has each message's text and a line per tool call, not reasoning or tool output", () => {
  const markdown = sessionMarkdown(MESSAGES, AT);

  expect(markdown).toBe(`# Fix the login redirect

Exported from newcode on 2026-12-22. Session \`session-1\`.

## You

Fix the login redirect
It loops.

## newcode · Build · Claude Sonnet 5.5

- \`[tool: read_file] src/login.ts: 40 lines\`

Fixed: the redirect now checks the session.
`);
});

test("the title heads the Markdown, or else the first prompt", () => {
  const heading = (title: string | null) =>
    sessionMarkdown(MESSAGES, { ...AT, title }).split("\n")[0];

  expect(heading("Login loop")).toBe("# Login loop");
  expect(heading("Login loop\nand more")).toBe("# Login loop");
  expect(heading("  ")).toBe("# Fix the login redirect");
  expect(heading(null)).toBe("# Fix the login redirect");
});

test("an export goes in the folder, and another of the same session replaces it", async () => {
  const path = await exportSession(MESSAGES, {
    sessionId: "session-1",
    title: null,
    format: "json",
    folder,
  });
  await exportSession(MESSAGES.slice(0, 1), {
    sessionId: "session-1",
    title: null,
    format: "json",
    folder,
  });

  expect(path).toBe(join(folder, "newcode-session-session-1.json"));
  const saved = JSON.parse(await readFile(path, "utf8"));
  expect(saved.sessionId).toBe("session-1");
  expect(saved.messages).toEqual(MESSAGES.slice(0, 1));
});

test.each([
  ["a link", symlink],
  ["a hard link", link],
] as const)("%s in its place isn't written through", async (_, make) => {
  const other = join(folder, "settings");
  await writeFile(other, "the user's own\n");
  await make(other, join(folder, "newcode-session-session-1.json"));
  const path = await exportSession(MESSAGES, {
    sessionId: "session-1",
    title: null,
    format: "json",
    folder,
  });
  expect(await readFile(other, "utf8")).toBe("the user's own\n");
  expect(JSON.parse(await readFile(path, "utf8")).sessionId).toBe("session-1");
});
