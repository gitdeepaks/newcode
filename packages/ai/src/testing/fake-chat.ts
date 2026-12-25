/** A scripted chat server, for a subagent's own requests. */

import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import type { ChatError } from "../chat-error";
import type { MessageMetadata } from "../message-metadata";
import { NO_USAGE } from "../usage";

/** What a scripted server answers one request with. */
export type ChatReply = (
  signal: AbortSignal | undefined,
) => ReadableStream<UIMessageChunk> | Promise<ReadableStream<UIMessageChunk>>;

export const streamOf = (chunks: UIMessageChunk[]) =>
  new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

export function text(said: string): UIMessageChunk[] {
  return [
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: said },
    { type: "text-end", id: "t" },
  ];
}
export const call = (toolCallId: string, toolName: string, input: object) =>
  ({ type: "tool-input-available", toolCallId, toolName, input }) as const;

const metadata = (more: Partial<MessageMetadata>): MessageMetadata => ({
  usage: NO_USAGE,
  contextTokens: 1,
  compactionId: null,
  ...more,
});

/** One request's reply. All of a child's have one id, as from the server. */
export const replies =
  (chunks: UIMessageChunk[], more: Partial<MessageMetadata> = {}): ChatReply =>
  () =>
    streamOf([
      { type: "start", messageId: "r1" },
      { type: "start-step" },
      ...chunks,
      { type: "finish-step" },
      {
        type: "finish",
        finishReason: "stop",
        messageMetadata: metadata(more),
      },
    ]);

export const refuses =
  (error: ChatError | string): ChatReply =>
  () => {
    throw new Error(typeof error === "string" ? error : JSON.stringify(error));
  };

/** Answers with `script`, in order, and keeps what it was sent. */
export function scriptedChat(script: ChatReply[]) {
  const requests: UIMessage[][] = [];
  const transport: ChatTransport<UIMessage> = {
    async sendMessages({ messages, abortSignal }) {
      requests.push(structuredClone(messages));
      const reply = script.shift();
      if (reply === undefined) {
        throw new Error("the test scripted no reply for this request");
      }
      return reply(abortSignal);
    },
    reconnectToStream: async () => null,
  };
  return { transport, requests };
}
