import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { NO_USAGE } from "newcode-ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { act, useState } from "react";
import { ThemeProvider } from "../../lib/theme";
import { ChatTranscript } from "./chat-transcript";

let rendered: Awaited<ReturnType<typeof testRender>> | undefined;

afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

const says = (id: string, text: string): CodingAgentUIMessage => ({
  id,
  role: "assistant",
  metadata: { usage: NO_USAGE, contextTokens: 0, compactionId: null },
  parts: [{ type: "text", text }],
});
const asks = (id: string, text: string): CodingAgentUIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

/** Counts how often a message is drawn: that reads its parts. */
function counted(message: CodingAgentUIMessage) {
  const { parts } = message;
  let draws = 0;
  Object.defineProperty(message, "parts", {
    enumerable: true,
    get() {
      draws += 1;
      return parts;
    },
  });
  return { message, draws: () => draws };
}

type Reply = { text: string; say: (text: string) => void };

/** A chat whose last reply `onReply` can go on with. */
function Chat({
  earlier,
  onReply,
  onClick,
}: {
  earlier: readonly CodingAgentUIMessage[];
  onReply: (reply: Reply) => void;
  onClick: (id: string, text: string) => void;
}) {
  const [text, setText] = useState("");
  onReply({ text, say: setText });
  return (
    <ChatTranscript
      width={80}
      height={30}
      contentWidth={76}
      messages={[...earlier, asks("u2", "second question"), says("a2", text)]}
      agent={{ mode: "build", name: null, modelId: "claude-haiku-5-5" }}
      streaming
      turnOpen
      turns={[]}
      diffsExpanded={false}
      busy={null}
      // A new one each time, as the chat screen has it.
      onSelectMessage={(id) => onClick(id, text)}
    />
  );
}

test("while a reply comes in, the messages before it aren't drawn again", async () => {
  const question = counted(asks("u1", "first question"));
  const answer = counted(says("a1", "first answer"));
  const replies: Reply[] = [];
  const clicked: string[] = [];
  const earlier = [question.message, answer.message];
  const screen = await testRender(
    <ThemeProvider>
      <Chat
        earlier={earlier}
        onReply={(reply) => replies.push(reply)}
        onClick={(id, text) => clicked.push(`${id} at "${text}"`)}
      />
    </ThemeProvider>,
    { width: 80, height: 30 },
  );
  rendered = screen;
  await screen.renderOnce();
  const before = [question.draws(), answer.draws()];

  for (const text of ["one", "one two", "one two three"]) {
    act(() => replies.at(-1)?.say(text));
    await screen.renderOnce();
  }
  expect(replies.at(-1)?.text).toBe("one two three");
  expect([question.draws(), answer.draws()]).toEqual(before);

  // A click still does what the newest function says.
  const row = screen
    .captureCharFrame()
    .split("\n")
    .findIndex((line) => line.includes("second question"));
  await act(() => screen.mockMouse.click(8, row));
  expect(clicked).toEqual(['u2 at "one two three"']);
});

test("the end of a chat that is longer than the screen is at its foot", async () => {
  const messages = [1, 2, 3, 4, 5].flatMap((turn) => [
    asks(`u${turn}`, `question ${turn}`),
    says(`a${turn}`, `answer ${turn}`),
  ]);
  const screen = await testRender(
    <ThemeProvider>
      <ChatTranscript
        width={80}
        height={30}
        contentWidth={76}
        messages={messages}
        agent={{ mode: "build", name: null, modelId: "claude-haiku-5-5" }}
        streaming={false}
        turnOpen={false}
        turns={[]}
        diffsExpanded={false}
        busy="Thinking…"
        onSelectMessage={null}
      />
    </ThemeProvider>,
    { width: 80, height: 30 },
  );
  rendered = screen;
  await screen.renderOnce();
  await screen.renderOnce();

  const rows = screen.captureCharFrame().split("\n").slice(0, 30);
  // One blank row is its margin.
  expect(rows[28]).toContain("Thinking…");
  // The scrollbar is beside it, all the way down.
  expect(rows[29]?.trim()).toMatch(/^[█▄▀]$/);
});
