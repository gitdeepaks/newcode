import { describe, expect, test } from "bun:test";
import type { FinishReason, InferUIMessageChunk } from "ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { chatErrorStatus, isTurnOver, openChatStream } from "./chat-stream";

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

/** Sends the chunks, then breaks, as with a connection that is lost. */
function breakingAfter(chunks: Chunk[]): ReadableStream<Chunk> {
  const left = [...chunks];
  return new ReadableStream({
    pull(controller) {
      const chunk = left.shift();
      if (chunk === undefined) {
        controller.error(new Error("lost"));
      } else {
        controller.enqueue(chunk);
      }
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
      String,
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

    const opened = await openChatStream(streamOf(chunks), String);

    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(await readAll(opened.stream)).toEqual(chunks);
    }
  });

  test("a stream that breaks after content ends with an error chunk", async () => {
    const chunks: Chunk[] = [
      { type: "start" },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: "Hello" },
    ];

    const opened = await openChatStream(breakingAfter(chunks), String);

    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(await readAll(opened.stream)).toEqual([
        ...chunks,
        { type: "error", errorText: "Error: lost" },
      ]);
    }
  });

  test("one that breaks before any content is reported", async () => {
    expect(
      await openChatStream(breakingAfter([{ type: "start" }]), String),
    ).toEqual({ ok: false, errorText: "Error: lost" });
  });
});

describe("isTurnOver", () => {
  const toolCall: CodingAgentUIMessage["parts"][number] = {
    type: "tool-read_file",
    toolCallId: "c1",
    state: "input-available",
    input: { path: "a.ts" },
  };
  const text: CodingAgentUIMessage["parts"][number] = {
    type: "text",
    text: "Done",
  };
  function message(
    ...parts: CodingAgentUIMessage["parts"]
  ): CodingAgentUIMessage {
    return { id: "a1", role: "assistant", parts };
  }

  test("no, while the last step waits for tool results", () => {
    expect(
      isTurnOver({
        responseMessage: message({ type: "step-start" }, text, toolCall),
        isAborted: false,
        finishReason: "tool-calls",
      }),
    ).toBe(false);
  });

  test("yes, when a limit cut off the reply during a tool call", () => {
    expect(
      isTurnOver({
        responseMessage: message(
          { type: "step-start" },
          { ...toolCall, state: "input-streaming" },
        ),
        isAborted: false,
        finishReason: "length",
      }),
    ).toBe(true);
  });

  test("yes, when only an earlier step called tools", () => {
    expect(
      isTurnOver({
        responseMessage: message(
          { type: "step-start" },
          toolCall,
          { type: "step-start" },
          text,
        ),
        isAborted: false,
        finishReason: "stop",
      }),
    ).toBe(true);
  });

  test.each<{
    name: string;
    isAborted: boolean;
    finishReason?: FinishReason;
  }>([
    { name: "stopped", isAborted: true },
    { name: "failed", isAborted: false, finishReason: "error" },
  ])("yes, when it was $name at a tool call", ({ isAborted, finishReason }) => {
    expect(
      isTurnOver({
        responseMessage: message({ type: "step-start" }, toolCall),
        isAborted,
        finishReason,
      }),
    ).toBe(true);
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
