/**
 * A scripted stand-in for a provider's HTTP API, for tests that check what
 * the agent sends and how it handles each response. Nothing leaves the
 * process.
 */

export type RecordedRequest = { url: string; body: string };

/** Answers one call: with a response, a throw, or a promise of either. */
export type ScriptedResponse = () => Response | Promise<Response>;

type FetchArgs = Parameters<typeof globalThis.fetch>;

/**
 * A `fetch` that answers each call with the next scripted response and
 * records what was sent. Calls past the end of the script repeat the last
 * response.
 */
export function scriptedFetch(responses: ReadonlyArray<ScriptedResponse>) {
  const requests: RecordedRequest[] = [];
  async function fakeFetch(input: FetchArgs[0], init?: FetchArgs[1]) {
    requests.push({
      url: input instanceof Request ? input.url : String(input),
      body: typeof init?.body === "string" ? init.body : "",
    });
    const respond = responses[Math.min(requests.length, responses.length) - 1];
    if (respond === undefined) {
      throw new Error("scriptedFetch needs at least one response");
    }
    return respond();
  }
  const fetch = Object.assign(fakeFetch, {
    preconnect: globalThis.fetch.preconnect,
  });
  return { fetch, requests };
}

/** A successful Anthropic Messages API reply with one text block. */
export function anthropicMessage(text = "ok"): Response {
  return Response.json({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: 10,
      output_tokens: 1,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  });
}

/** A successful OpenAI Responses API reply with one text. */
export function openaiResponse(text: string): Response {
  return Response.json({
    id: "resp_test",
    object: "response",
    created_at: 0,
    model: "gpt-6-luna",
    status: "completed",
    output: [
      {
        id: "msg_test",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
  });
}

/** An Anthropic API error reply. */
export function anthropicError(
  status: number,
  type: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { type: "error", error: { type, message } },
    { status, headers },
  );
}
