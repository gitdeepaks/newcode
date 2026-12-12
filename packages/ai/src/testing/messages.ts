import type { ModelMessage } from "ai";

/** Builders for model-message histories in tests. */

export function user(text: string): ModelMessage {
  return { role: "user", content: text };
}

export function reply(text: string): ModelMessage {
  return { role: "assistant", content: text };
}

export function call(id: string): ModelMessage {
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

export function result(id: string, text: string): ModelMessage {
  return {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: id,
        toolName: "read_file",
        output: { type: "text", value: text },
      },
    ],
  };
}

export function toolCallIds(messages: readonly ModelMessage[]): string[] {
  return messages.flatMap((message) =>
    message.role === "assistant" && typeof message.content !== "string"
      ? message.content.flatMap((part) =>
          part.type === "tool-call" ? [part.toolCallId] : [],
        )
      : [],
  );
}

export function toolResultIds(messages: readonly ModelMessage[]): string[] {
  return messages.flatMap((message) =>
    message.role === "tool"
      ? message.content.flatMap((part) =>
          part.type === "tool-result" ? [part.toolCallId] : [],
        )
      : [],
  );
}
