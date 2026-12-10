import { describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { pruneAgentContext } from "./context";

function textMessage(index: number): ModelMessage {
  return index % 2 === 1
    ? { role: "user", content: `m${index}` }
    : { role: "assistant", content: `m${index}` };
}

function toolCall(id: string): ModelMessage {
  return {
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: id,
        toolName: "read_file",
        input: { path: `${id}.ts` },
      },
    ],
  };
}

function toolResult(id: string): ModelMessage {
  return {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: id,
        toolName: "read_file",
        output: { type: "text", value: `contents of ${id}` },
      },
    ],
  };
}

describe("pruneAgentContext", () => {
  test("keeps only the last 12 messages, so the first request falls out", () => {
    const history = Array.from({ length: 14 }, (_, i) => textMessage(i + 1));

    const context = pruneAgentContext(history);

    expect(context.map((message) => message.content)).toEqual([
      "m3",
      "m4",
      "m5",
      "m6",
      "m7",
      "m8",
      "m9",
      "m10",
      "m11",
      "m12",
      "m13",
      "m14",
    ]);
  });

  test("drops tool calls and results older than the last two messages", () => {
    const history: ModelMessage[] = [
      { role: "user", content: "fix the bug" },
      toolCall("a"),
      toolResult("a"),
      toolCall("b"),
      toolResult("b"),
    ];

    const context = pruneAgentContext(history);

    expect(context).toEqual([
      { role: "user", content: "fix the bug" },
      toolCall("b"),
      toolResult("b"),
    ]);
  });
});
