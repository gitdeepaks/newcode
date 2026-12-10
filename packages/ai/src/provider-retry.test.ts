import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { APICallError } from "ai";
import type { ChatError } from "./chat-error";
import { createCodingAgent } from "./server";
import {
  anthropicError,
  anthropicMessage,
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

type Outcome = { ok: true } | Partial<ChatError>;

/** Runs one agent request against the script; returns what happened. */
async function runScript(responses: ReadonlyArray<() => Response>) {
  const provider = scriptedFetch(responses);
  const waits: number[] = [];
  const agent = createCodingAgent("build", "claude-sonnet-4-6", {
    fetch: provider.fetch,
    clock: {
      sleep: async (ms) => {
        waits.push(ms);
      },
      // No jitter, so waits are exact.
      random: () => 0,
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
  ] satisfies Array<{
    name: string;
    responses: Array<() => Response>;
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
