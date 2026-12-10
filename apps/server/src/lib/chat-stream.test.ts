import { describe, expect, test } from "bun:test";
import type { InferUIMessageChunk } from "ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { chatErrorStatus, openChatStream } from "./chat-stream";

type Chunk = InferUIMessageChunk<CodingAgentUIMessage>;

function streamOf(chunks: Chunk[]): ReadableStream<Chunk> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

async function readAll(stream: ReadableStream<Chunk>): Promise<Chunk[]> {
  const chunks: Chunk[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

describe("openChatStream", () => {
  test("reports an error that comes before any content", async () => {
    const opened = await openChatStream(
      streamOf([
        { type: "start" },
        { type: "error", errorText: '{"kind":"overloaded","message":"x"}' },
        { type: "finish" },
      ]),
    );

    expect(opened).toEqual({
      ok: false,
      errorText: '{"kind":"overloaded","message":"x"}',
    });
  });

  test("replays every chunk once content has started", async () => {
    const chunks: Chunk[] = [
      { type: "start" },
      { type: "start-step" },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: "Hello" },
      { type: "error", errorText: "later failure" },
      { type: "finish" },
    ];

    const opened = await openChatStream(streamOf(chunks));

    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(await readAll(opened.stream)).toEqual(chunks);
    }
  });
});

describe("chatErrorStatus", () => {
  test("gives each kind its HTTP status", () => {
    expect(
      chatErrorStatus({
        kind: "rate_limited",
        retryAfterSeconds: 100,
        message: "",
      }),
    ).toBe(429);
    expect(chatErrorStatus({ kind: "overloaded", message: "" })).toBe(503);
    expect(chatErrorStatus({ kind: "context_overflow", message: "" })).toBe(
      400,
    );
    expect(chatErrorStatus({ kind: "auth", message: "" })).toBe(502);
    expect(chatErrorStatus({ kind: "unknown", message: "" })).toBe(500);
  });
});
