import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import type { UIMessage } from "ai";
import { NO_USAGE } from "newcode-ai";
import { act } from "react";
import { ThemeProvider } from "../../lib/theme";
import { ChatMessage } from "./chat-message";

let rendered: Awaited<ReturnType<typeof testRender>> | undefined;

afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

const message: UIMessage = {
  id: "a1",
  role: "assistant",
  metadata: {
    usage: NO_USAGE,
    contextTokens: 0,
    compactionId: null,
    cutOffBy: "balance",
  },
  parts: [
    { type: "step-start" },
    {
      type: "tool-write_file",
      toolCallId: "c1",
      state: "input-streaming",
      input: { path: "a.ts", content: "con" },
    },
  ],
};

async function frameOf(shown: UIMessage, streaming: boolean) {
  const screen = await testRender(
    <ThemeProvider>
      <ChatMessage
        message={shown}
        width={100}
        mode="build"
        streaming={streaming}
      />
    </ThemeProvider>,
    { width: 100, height: 20 },
  );
  rendered = screen;
  await screen.renderOnce();
  return screen.captureCharFrame();
}

test("a file write the balance cut off is shown as not done", async () => {
  const frame = await frameOf(message, false);

  expect(frame).toContain("a.ts not run: the call was incomplete");
  expect(frame).toContain("Reply cut off: your credits ran low.");
  expect(frame).toContain("a.ts was not changed.");
});

test("a tool call still arriving is not called incomplete", async () => {
  const { metadata: _, ...arriving } = message;

  const frame = await frameOf(arriving, true);

  expect(frame).toContain("writing a.ts");
  expect(frame).not.toContain("not run");
});

/** An edit that changed `count` lines, as edit_file returns it. */
function editOf(count: number): UIMessage {
  const removed = Array.from({ length: count }, (_, i) => `-old line ${i + 1}`);
  const added = Array.from({ length: count }, (_, i) => `+new line ${i + 1}`);
  const diff = [
    "--- src/a.ts",
    "+++ src/a.ts",
    `@@ -1,${count} +1,${count} @@`,
    ...removed,
    ...added,
    "",
  ].join("\n");
  return {
    id: "a2",
    role: "assistant",
    parts: [
      { type: "step-start" },
      {
        type: "tool-edit_file",
        toolCallId: "c2",
        state: "output-available",
        input: { path: "src/a.ts", oldString: "old", newString: "new" },
        output: {
          replacements: 1,
          matchedBy: ["exact"],
          change: {
            diff,
            linesAdded: count,
            linesRemoved: count,
            totalLines: count,
            diffTruncated: false,
          },
        },
      },
    ],
  };
}

async function frameOfEdit(shown: UIMessage, diffsExpanded: boolean) {
  const screen = await testRender(
    <ThemeProvider>
      <ChatMessage
        message={shown}
        width={100}
        mode="build"
        diffsExpanded={diffsExpanded}
      />
    </ThemeProvider>,
    { width: 100, height: 80 },
  );
  rendered = screen;
  await screen.renderOnce();
  return screen.captureCharFrame();
}

test("an edit shows its diff with line numbers", async () => {
  const frame = await frameOfEdit(editOf(2), false);

  expect(frame).toContain("src/a.ts: +2 -2");
  expect(frame).toMatch(/1\s+-\s*old line 1/);
  expect(frame).toMatch(/2\s+\+\s*new line 2/);
  expect(frame).not.toContain("more lines");
});

test("a long diff is collapsed past 20 lines, with the key to expand it", async () => {
  const frame = await frameOfEdit(editOf(15), false);

  expect(frame).toContain("old line 15");
  expect(frame).toContain("new line 5");
  expect(frame).not.toContain("new line 6");
  expect(frame).toContain("10 more lines · ctrl+o to show all diffs");
});

test("an expanded diff shows every line", async () => {
  const frame = await frameOfEdit(editOf(15), true);

  expect(frame).toContain("new line 15");
  expect(frame).not.toContain("more lines");
});

test("a patch names each file above its diff", async () => {
  function changeOf(path: string, line: string) {
    return {
      diff: `--- /dev/null\n+++ ${path}\n@@ -0,0 +1 @@\n+${line}\n`,
      linesAdded: 1,
      linesRemoved: 0,
      totalLines: 1,
      diffTruncated: false,
    };
  }
  const patch: UIMessage = {
    id: "a3",
    role: "assistant",
    parts: [
      { type: "step-start" },
      {
        type: "tool-apply_patch",
        toolCallId: "c3",
        state: "output-available",
        input: { patch: "*** Begin Patch\n*** End Patch" },
        output: {
          files: [
            {
              path: "src/one.ts",
              action: "added",
              change: changeOf("src/one.ts", "first"),
            },
            {
              path: "src/two.ts",
              action: "added",
              change: changeOf("src/two.ts", "second"),
            },
          ],
        },
      },
    ],
  };

  const lines = (await frameOfEdit(patch, false)).split("\n");
  const row = (text: string) => lines.findIndex((line) => line.includes(text));
  const label = (path: string) =>
    lines.findIndex((line) => line.trim() === path);

  expect(label("src/one.ts")).toBeGreaterThan(row("added src/one.ts, added"));
  expect(label("src/one.ts")).toBeLessThan(row("first"));
  expect(label("src/two.ts")).toBeGreaterThan(row("first"));
  expect(label("src/two.ts")).toBeLessThan(row("second"));
});
