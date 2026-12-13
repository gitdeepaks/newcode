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
