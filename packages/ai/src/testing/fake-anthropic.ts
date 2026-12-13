/** Scripted replies from Anthropic's streaming Messages API. */

type ReplyUsage = {
  input: number;
  output: number;
  cacheRead?: number;
};

type ReplyContent =
  | { text: string }
  | { tool: string; toolCallId: string; input: object }
  | { tool: string; toolCallId: string; partialInput: string };

/** A whole streamed reply: text or a tool call, or several in one step. */
export function streamedReply(
  content: ReplyContent | readonly ReplyContent[],
  usage: ReplyUsage,
): Response {
  const blocks = [content].flat();
  return eventStream([
    messageStart(usage),
    ...blocks.flatMap((block, index) => [
      ...openBlock(block, index),
      { type: "content_block_stop", index },
    ]),
    {
      type: "message_delta",
      delta: {
        stop_reason: blocks.some((block) => "tool" in block)
          ? "tool_use"
          : "end_turn",
        stop_sequence: null,
      },
      usage: { output_tokens: usage.output },
    },
    { type: "message_stop" },
  ]);
}

/**
 * A tool call that ran into `max_tokens` while its input was being written.
 * The real API doesn't close the block either.
 */
export function cutOffToolCall(
  tool: string,
  partialInput: string,
  usage: ReplyUsage,
): Response {
  return eventStream([
    messageStart(usage),
    ...openBlock({ tool, toolCallId: "call_cut", partialInput }, 0),
    {
      type: "message_delta",
      delta: { stop_reason: "max_tokens", stop_sequence: null },
      usage: { output_tokens: usage.output },
    },
    { type: "message_stop" },
  ]);
}

/** A reply that starts, then says nothing more until it is aborted. */
export function unfinishedReply(
  text: string,
  signal: AbortSignal | null | undefined,
): Response {
  return eventStream(
    [messageStart({ input: 1, output: 1 }), ...openBlock({ text }, 0)],
    signal ?? undefined,
  );
}

/** Anthropic refusing the request outright. */
export function refusedRequest(): Response {
  return Response.json(
    {
      type: "error",
      error: { type: "invalid_request_error", message: "No." },
    },
    { status: 400 },
  );
}

type StreamEvent = { type: string; [field: string]: unknown };

function messageStart({ input, cacheRead = 0 }: ReplyUsage): StreamEvent {
  return {
    type: "message_start",
    message: {
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5-5",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: input,
        output_tokens: 1,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: cacheRead,
      },
    },
  };
}

function openBlock(content: ReplyContent, index: number): StreamEvent[] {
  return [
    {
      type: "content_block_start",
      index,
      content_block:
        "tool" in content
          ? {
              type: "tool_use",
              id: content.toolCallId,
              name: content.tool,
              input: {},
            }
          : { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index,
      delta:
        "tool" in content
          ? {
              type: "input_json_delta",
              partial_json:
                "partialInput" in content
                  ? content.partialInput
                  : JSON.stringify(content.input),
            }
          : { type: "text_delta", text: content.text },
    },
  ];
}

/** Server-sent events; with a `signal`, the stream stays open until it aborts. */
function eventStream(events: StreamEvent[], signal?: AbortSignal): Response {
  const body = new ReadableStream<string>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
        );
      }
      if (signal === undefined) {
        controller.close();
      } else {
        signal.addEventListener("abort", () => controller.error(signal.reason));
      }
    },
  }).pipeThrough(new TextEncoderStream());
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
}
