import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { startTestDatabase } from "@newcode/db/testing";
import { Hono } from "hono";
import type { CodingModelId } from "newcode-ai";
import { z } from "zod";
import type { AuthVariables } from "../middleware/auth";
import {
  refusedRequest,
  streamedReply,
  unfinishedReply,
} from "../testing/fake-anthropic";
import { createFakePolar } from "../testing/fake-polar";

// The real routes and database queries; only the model provider, Polar and
// sign-in are stood in for.
await startTestDatabase();
const { prisma } = await import("@newcode/db");
const { setPaymentsService } = await import("../lib/payments");
const { chatRoutes } = await import("./chat");
const { paymentRoutes } = await import("./payments");
const { sessionRoutes } = await import("./sessions");

const USER = "user_1";
const app = new Hono<AuthVariables>()
  .use("*", async (c, next) => {
    c.set("userId", USER);
    await next();
  })
  .route("/chat", chatRoutes)
  .route("/sessions", sessionRoutes)
  .route("/payments", paymentRoutes);

type Reply = (init: RequestInit | undefined) => Response;
let replies: Reply[] = [];
let modelCalls = 0;
let polar = createFakePolar(1_000);
let sessionId = "";

const realFetch = globalThis.fetch;
const savedKeys = {
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
};

beforeAll(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.OPENAI_API_KEY = "test-key";
  async function fakeFetch(
    _input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) {
    modelCalls += 1;
    const reply = replies.shift();
    if (reply === undefined) {
      throw new Error("the test scripted no reply for this call");
    }
    return reply(init);
  }
  globalThis.fetch = Object.assign(fakeFetch, {
    preconnect: realFetch.preconnect,
  });
});

afterAll(() => {
  globalThis.fetch = realFetch;
  for (const [name, value] of Object.entries(savedKeys)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

beforeEach(async () => {
  replies = [];
  modelCalls = 0;
  polar = createFakePolar(1_000);
  setPaymentsService(polar.service);
  await prisma.session.deleteMany();
  ({ id: sessionId } = await prisma.session.create({ data: { userId: USER } }));
});

function user(id: string, text = "Go") {
  return { id, role: "user", parts: [{ type: "text", text }] };
}

/** A reply whose `count` steps each read a file, with the results in. */
function replyWithToolResults(id: string, count: number) {
  return {
    id,
    role: "assistant",
    parts: Array.from({ length: count }, (_, index) => [
      { type: "step-start" },
      {
        type: "tool-read_file",
        toolCallId: `call_${index + 1}`,
        state: "output-available",
        input: { path: "a.ts" },
        output: { content: "x", totalLines: 1, truncated: false },
      },
    ]).flat(),
  };
}

function post(
  path: string,
  body: object,
  { method = "POST", signal }: { method?: string; signal?: AbortSignal } = {},
) {
  return app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  });
}

function chat(
  messages: object[],
  {
    modelId = "claude-sonnet-5-5",
    ...options
  }: { modelId?: CodingModelId; signal?: AbortSignal } = {},
) {
  return post(
    `/chat/${sessionId}`,
    { messages, mode: "build", modelId },
    options,
  );
}

const startChunkSchema = z.object({
  type: z.literal("start"),
  messageId: z.string(),
});

/** Reads a reply to its end and returns its message id. */
async function readReply(res: Response): Promise<string> {
  expect(res.status).toBe(200);
  const body = await res.text();
  for (const line of body.split("\n")) {
    if (line.startsWith("data: {")) {
      const start = startChunkSchema.safeParse(JSON.parse(line.slice(6)));
      if (start.success) {
        return start.data.messageId;
      }
    }
  }
  throw new Error(`no message id in ${body}`);
}

const readsFile = (index: number, input: number, output: number) => () =>
  streamedReply(
    { tool: "read_file", toolCallId: `call_${index}`, input: { path: "a.ts" } },
    { input, output },
  );
const says =
  (input: number, output: number, cacheRead = 0) =>
  () =>
    streamedReply({ text: "Done" }, { input, output, cacheRead });

test("a turn of 5 round trips is charged once, for what all of them used", async () => {
  // Each: 10,000 × $2/M + 1,000 × $10/M = $0.03. Five: $0.15 = 7.5 credits.
  replies = [1, 2, 3, 4].map((index) => readsFile(index, 10_000, 1_000));
  replies.push(says(10_000, 1_000));

  let replyId = await readReply(await chat([user("u1")]));
  for (const done of [1, 2, 3, 4]) {
    expect(polar.events).toEqual([]);
    replyId = await readReply(
      await chat([user("u1"), replyWithToolResults(replyId, done)]),
    );
  }

  expect(modelCalls).toBe(5);
  expect(polar.events).toEqual([
    {
      externalCustomerId: USER,
      credits: 8,
      eventId: "u1:0",
      metadata: {
        sessionId,
        turnId: "u1",
        modelId: "claude-sonnet-5-5",
        mode: "build",
        inputTokens: 50_000,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 5_000,
        reasoningTokens: 0,
        costUsd: 0.15,
      },
    },
  ]);
});

test("a turn that fails before the model answers costs nothing", async () => {
  replies = [refusedRequest];

  const res = await chat([user("u1")]);

  expect(res.status).toBe(500);
  // The failed stream is drained in the background.
  await Bun.sleep(100);
  expect(polar.events).toEqual([]);
  expect(await prisma.turn.count()).toBe(0);
});

test("stopping a turn charges its finished calls and the one cut off", async () => {
  const abort = new AbortController();
  replies = [
    // 100,000 × $2/M + 1,000 × $10/M = $0.21
    readsFile(1, 100_000, 1_000),
    (init) => unfinishedReply("x".repeat(4_000), init?.signal),
  ];
  const replyId = await readReply(await chat([user("u1")]));

  const res = await chat([user("u1"), replyWithToolResults(replyId, 1)], {
    signal: abort.signal,
  });
  const reader = res.body?.getReader();
  await reader?.read();
  await Bun.sleep(50);
  abort.abort();
  await Bun.sleep(200);

  const records = await prisma.usageRecord.findMany({
    orderBy: { createdAt: "asc" },
    select: { estimated: true, outputTokens: true },
  });
  expect(records).toEqual([
    { estimated: false, outputTokens: 1_000 },
    { estimated: true, outputTokens: 1_000 },
  ]);
  // $0.21, plus 1,000 × $10/M = $0.01 for the text, plus a little input:
  // just over 11 credits.
  expect(polar.events.map(({ credits }) => credits)).toEqual([12]);
});

test("a turn abandoned during a tool is charged when the next one starts", async () => {
  // 10,000 × $2/M = $0.02 and 10 × $10/M: just over 1 credit.
  replies = [readsFile(1, 10_000, 10), says(1_000, 10)];
  await readReply(await chat([user("u1")]));
  expect(polar.events).toEqual([]);

  await readReply(await chat([user("u1"), user("u2")]));

  expect(
    polar.events.map(({ eventId, credits }) => [eventId, credits]),
  ).toEqual([
    ["u1:0", 2],
    ["u2:0", 1],
  ]);
});

test("a charge Polar missed is sent with the next turn", async () => {
  replies = [says(1_000, 10), says(1_000, 10)];
  polar.setDown(true);
  await readReply(await chat([user("u1")]));
  expect(polar.events).toEqual([]);

  polar.setDown(false);
  await readReply(await chat([user("u2")]));

  expect(polar.events.map(({ eventId }) => eventId)).toEqual(["u1:0", "u2:0"]);
});

test("a suggestion is paid for by the next turn, in the same charge", async () => {
  // Recorded directly: the route's suggestion model is OpenAI's.
  const { recordSideUsage } = await import("../lib/billing");
  await prisma.$transaction((db) =>
    recordSideUsage(db, sessionId, "suggestion", {
      modelId: "gpt-6-luna",
      usage: {
        inputTokens: 100_000,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        costUsd: 0.01,
      },
    }),
  );
  expect(polar.events).toEqual([]);

  // 6,000 × $2/M = $0.012, and $0.01 for the suggestion: 2 credits.
  replies = [refusedRequest, says(6_000, 0)];
  await chat([user("u1")]);
  await Bun.sleep(100);
  expect(polar.events).toEqual([]);
  await readReply(await chat([user("u2")]));

  expect(polar.events.map(({ credits }) => credits)).toEqual([2]);
});

test("starting a turn takes the model's minimum, and says so", async () => {
  polar.setGranted(78);

  const res = await chat([user("u1")]);

  expect(res.status).toBe(402);
  expect(await res.json()).toMatchObject({
    kind: "insufficient_credits",
    requiredCredits: 79,
    remainingCredits: 78,
  });
  expect(modelCalls).toBe(0);
  replies = [says(1_000, 10)];
  await readReply(await chat([user("u1")], { modelId: "claude-haiku-5-5" }));
});

test("a turn under way goes on below the minimum, until credits run out", async () => {
  polar.setGranted(79);
  // 500,000 × $2/M = $1 = 50 credits: 29 left, then 29 more than there are.
  replies = [readsFile(1, 500_000, 0), readsFile(2, 500_000, 0)];
  let replyId = await readReply(await chat([user("u1")]));
  replyId = await readReply(
    await chat([user("u1"), replyWithToolResults(replyId, 1)]),
  );

  const res = await chat([user("u1"), replyWithToolResults(replyId, 2)]);

  expect(res.status).toBe(402);
  expect(modelCalls).toBe(2);
  // Stopped for good, so what it used is charged.
  expect(polar.events.map(({ credits }) => credits)).toEqual([100]);
});

test("a session refuses turns past its budget until it is raised", async () => {
  const budget = `/sessions/${sessionId}/budget`;
  expect(
    (await post(budget, { budgetCredits: 5 }, { method: "PUT" })).status,
  ).toBe(200);
  // 50,000 × $2/M = $0.10 = 5 credits.
  replies = [says(50_000, 0), says(50_000, 0)];
  await readReply(await chat([user("u1")]));

  const refused = await chat([user("u2")]);
  expect(refused.status).toBe(402);
  expect(await refused.json()).toMatchObject({
    kind: "budget_exceeded",
    budgetCredits: 5,
    spentCredits: 5,
  });

  await post(budget, { budgetCredits: 10 }, { method: "PUT" });
  await readReply(await chat([user("u2")]));
  const spent = await app.request(budget);
  expect(await spent.json()).toEqual({ budgetCredits: 10, spentCredits: 10 });
});

test("another user's session has no budget to see or set", async () => {
  const other = await prisma.session.create({ data: { userId: "user_2" } });
  const budget = `/sessions/${other.id}/budget`;

  expect((await app.request(budget)).status).toBe(404);
  expect(
    (await post(budget, { budgetCredits: 5 }, { method: "PUT" })).status,
  ).toBe(404);
});

test("a user message from another session is refused", async () => {
  const other = await prisma.session.create({ data: { userId: "user_2" } });
  await prisma.message.create({
    data: {
      id: "theirs",
      sessionId: other.id,
      role: "user",
      mode: "build",
      payload: {},
    },
  });

  expect((await chat([user("theirs")])).status).toBe(400);
  expect(modelCalls).toBe(0);
});

test("usage reports the week's cost by model and by session", async () => {
  // 10,000 × $2/M = $0.02 on Sonnet, 10,000 × $0.10/M = $0.001 on Haiku.
  replies = [says(10_000, 0), says(10_000, 0)];
  await readReply(await chat([user("u1", "Fix the bug")]));
  await readReply(await chat([user("u2")], { modelId: "claude-haiku-5-5" }));
  await prisma.usageRecord.create({
    data: {
      sessionId,
      kind: "reply",
      model: "claude-sonnet-5-5",
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      costUsd: 99,
      createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000),
    },
  });

  const res = await app.request("/payments/usage");

  expect(await res.json()).toMatchObject({
    granted: 1_000,
    used: 2,
    recent: {
      days: 7,
      totalCostUsd: 0.021,
      models: [
        { label: "Claude Sonnet 5.5", costUsd: 0.02 },
        { label: "Claude Haiku 5.5", costUsd: 0.001 },
      ],
      sessions: [{ id: sessionId, title: "Fix the bug", costUsd: 0.021 }],
    },
  });
});
