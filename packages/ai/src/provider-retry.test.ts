import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { APICallError } from "ai";
import type { ChatError } from "./chat-error";
import {
  createRetryingFetch,
  ProviderTimeoutError,
  type RetryClock,
} from "./provider-retry";
import { createCodingAgent } from "./server";
import {
  anthropicError,
  anthropicMessage,
  type ScriptedResponse,
  scriptedFetch,
} from "./testing/fake-provider";
import { toChatError } from "./to-chat-error";

const savedAnthropicKey = process.env.ANTHROPIC_API_KEY;
beforeAll(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
});
afterAll(() => {
  if (savedAnthropicKey === undefined) {
    delete process.env.ANTHROPIC_API_KEY;
  } else {
    process.env.ANTHROPIC_API_KEY = savedAnthropicKey;
  }
});

const rateLimited = (retryAfter: string) => () =>
  anthropicError(429, "rate_limit_error", "Rate limited", {
    "retry-after": retryAfter,
  });
const overloaded = () => anthropicError(529, "overloaded_error", "Overloaded");
const serverError = () => anthropicError(500, "api_error", "Internal error");
const unauthorized = () =>
  anthropicError(401, "authentication_error", "invalid x-api-key");
const ok = () => anthropicMessage("done");
const connectionReset = () => {
  throw Object.assign(new Error("The socket connection was closed"), {
    code: "ECONNRESET",
  });
};
/** Never answers, like a dead connection nobody closed. */
const hangs = () => new Promise<Response>(() => {});
/** Accepts the request, then breaks before sending any of the body. */
const resetBeforeBody = () =>
  new Response(
    new ReadableStream({
      pull(controller) {
        controller.error(new Error("ECONNRESET"));
      },
    }),
    { headers: { "content-type": "application/json" } },
  );

type Outcome = { ok: true } | Partial<ChatError>;

/** Runs one agent request against the script; returns what happened. */
async function runScript(responses: ReadonlyArray<ScriptedResponse>) {
  const provider = scriptedFetch(responses);
  const waits: number[] = [];
  const agent = createCodingAgent("build", "claude-sonnet-5-5", {
    fetch: provider.fetch,
    clock: {
      sleep: async (ms) => {
        waits.push(ms);
      },
      // No jitter, so waits are exact.
      random: () => 0,
      // Fires once everything that can finish has: only a hang is left.
      startTimer: (_, onFire) => {
        const timer = setTimeout(onFire, 20);
        return () => clearTimeout(timer);
      },
    },
  });
  let outcome: Outcome;
  try {
    await agent.generate({ prompt: "Fix the failing test" });
    outcome = { ok: true };
  } catch (error) {
    outcome = toChatError(error);
  }
  return { attempts: provider.requests.length, waits, outcome };
}

describe("retry policy", () => {
  test.each([
    {
      name: "429 short",
      responses: [rateLimited("2"), ok],
      attempts: 2,
      waits: [2_000],
      outcome: { ok: true },
    },
    {
      name: "429 long",
      responses: [rateLimited("100")],
      attempts: 1,
      waits: [],
      outcome: { kind: "rate_limited", retryAfterSeconds: 100 },
    },
    {
      name: "529",
      responses: [overloaded],
      attempts: 4,
      waits: [500, 1_000, 2_000],
      outcome: { kind: "overloaded" },
    },
    {
      name: "500",
      responses: [serverError, ok],
      attempts: 2,
      waits: [500],
      outcome: { ok: true },
    },
    {
      name: "401",
      responses: [unauthorized],
      attempts: 1,
      waits: [],
      outcome: { kind: "auth" },
    },
    {
      name: "connection error, then success",
      responses: [connectionReset, ok],
      attempts: 2,
      waits: [500],
      outcome: { ok: true },
    },
    {
      name: "connection lost before the first byte, then success",
      responses: [resetBeforeBody, ok],
      attempts: 2,
      waits: [500],
      outcome: { ok: true },
    },
    {
      name: "connection error every time",
      responses: [connectionReset],
      attempts: 4,
      waits: [500, 1_000, 2_000],
      outcome: { kind: "overloaded" },
    },
    {
      name: "hung first byte",
      responses: [hangs, ok],
      attempts: 1,
      waits: [],
      outcome: { kind: "timeout" },
    },
  ] satisfies Array<{
    name: string;
    responses: ScriptedResponse[];
    attempts: number;
    waits: number[];
    outcome: Outcome;
  }>)("$name", async ({ responses, attempts, waits, outcome }) => {
    const result = await runScript(responses);

    expect(result.attempts).toBe(attempts);
    expect(result.waits).toEqual(waits);
    expect(result.outcome).toMatchObject(outcome);
  });

  test("retries a 429 only once, even when retry-after fits", async () => {
    const result = await runScript([rateLimited("1"), rateLimited("1"), ok]);

    expect(result.attempts).toBe(2);
    expect(result.outcome).toMatchObject({
      kind: "rate_limited",
      retryAfterSeconds: 1,
    });
  });

  test("a 429 without retry-after fails fast", async () => {
    const result = await runScript([
      () => anthropicError(429, "rate_limit_error", "Rate limited"),
    ]);

    expect(result.attempts).toBe(1);
    expect(result.outcome).toMatchObject({
      kind: "rate_limited",
      retryAfterSeconds: null,
    });
  });

  test("keeps total waiting within 10 s", async () => {
    // 3.5 s of server-error backoff leaves 6.5 s, so retry-after 7 fails.
    const result = await runScript([
      serverError,
      serverError,
      serverError,
      rateLimited("7"),
    ]);

    expect(result.waits).toEqual([500, 1_000, 2_000]);
    expect(result.attempts).toBe(4);
    expect(result.outcome).toMatchObject({ kind: "rate_limited" });
  });
});

describe("silence limits", () => {
  const TIMEOUTS = { firstByteMs: 90_000, idleMs: 30_000 };

  /** A clock whose timers fire only when the test says so. */
  function manualClock() {
    const timers = new Map<symbol, { ms: number; fire: () => void }>();
    const clock: RetryClock = {
      sleep: async () => {},
      random: () => 0,
      startTimer: (ms, fire) => {
        const id = Symbol("timer");
        timers.set(id, { ms, fire });
        return () => timers.delete(id);
      },
    };
    return { clock, pending: () => [...timers.values()] };
  }

  /** A body that sends `chunks`, then goes silent without closing. */
  function stalledBody(chunks: string[]) {
    const queue = [...chunks];
    return new Response(
      new ReadableStream({
        pull(controller) {
          const chunk = queue.shift();
          if (chunk === undefined) {
            return new Promise(() => {});
          }
          controller.enqueue(new TextEncoder().encode(chunk));
        },
      }),
    );
  }

  test("an open stream that goes quiet ends in a timeout, with what came before it intact", async () => {
    const { clock, pending } = manualClock();
    const { fetch } = scriptedFetch([() => stalledBody(["one ", "two "])]);
    const response = await createRetryingFetch(fetch, {
      timeouts: TIMEOUTS,
      clock,
    })("https://provider.test");
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();

    const first = await reader?.read();
    const second = await reader?.read();
    expect(decoder.decode(first?.value) + decoder.decode(second?.value)).toBe(
      "one two ",
    );

    const third = reader?.read();
    await Bun.sleep(0);
    expect(pending().map(({ ms }) => ms)).toEqual([30_000]);
    for (const timer of pending()) {
      timer.fire();
    }
    await expect(third).rejects.toBeInstanceOf(ProviderTimeoutError);
  });

  test("a finished stream leaves no timer running", async () => {
    const { clock, pending } = manualClock();
    const { fetch } = scriptedFetch([() => new Response("all of it")]);

    const response = await createRetryingFetch(fetch, {
      timeouts: TIMEOUTS,
      clock,
    })("https://provider.test");

    expect(await response.text()).toBe("all of it");
    expect(pending()).toEqual([]);
  });

  test("the caller's own abort is passed on, not retried", async () => {
    const provider = scriptedFetch([hangs]);
    const abort = new AbortController();
    const request = createRetryingFetch(provider.fetch, {
      timeouts: TIMEOUTS,
      clock: manualClock().clock,
    })("https://provider.test", { signal: abort.signal });

    abort.abort(new Error("user pressed Esc"));

    await expect(request).rejects.toThrow("user pressed Esc");
    expect(provider.requests).toHaveLength(1);
  });
});

describe("toChatError", () => {
  test("maps a prompt-too-long 400 to context_overflow", () => {
    const error = new APICallError({
      message: "prompt is too long: 250000 tokens > 200000 maximum",
      url: "https://api.anthropic.com/v1/messages",
      requestBodyValues: {},
      statusCode: 400,
    });

    expect(toChatError(error)).toEqual({
      kind: "context_overflow",
      message: "prompt is too long: 250000 tokens > 200000 maximum",
    });
  });

  test("maps anything that isn't a provider error to unknown", () => {
    expect(toChatError(new Error("socket hang up"))).toEqual({
      kind: "unknown",
      message: "socket hang up",
    });
  });
});
