import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { startTestDatabase } from "@newcode/db/testing";
import { Hono } from "hono";
import { z } from "zod";
import type { AuthVariables } from "../middleware/auth";
import { createFakePolar } from "../testing/fake-polar";

// The real routes and database; only the model provider, Polar and sign-in
// are stood in for.
await startTestDatabase();
const { prisma } = await import("@newcode/db");
const { setPaymentsService } = await import("../lib/payments");
const { sessionRoutes } = await import("./sessions");

const USER = "user_1";
const app = new Hono<AuthVariables>()
  .use("*", async (c, next) => {
    c.set("userId", c.req.header("x-user") ?? USER);
    await next();
  })
  .route("/sessions", sessionRoutes);

let titleReplies: string[] = [];
let modelCalls = 0;
const realFetch = globalThis.fetch;
const savedKey = process.env.OPENAI_API_KEY;

/** What OpenAI's Responses API answers, with `text` as the whole reply. */
function openaiResponse(text: string): Response {
  return Response.json({
    id: "resp_1",
    object: "response",
    created_at: 0,
    status: "completed",
    model: "gpt-6-luna",
    output: [
      {
        type: "message",
        id: "msg_1",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    incomplete_details: null,
    usage: {
      input_tokens: 400,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 6,
      output_tokens_details: { reasoning_tokens: 0 },
    },
  });
}

beforeAll(() => {
  process.env.OPENAI_API_KEY = "test-key";
  async function fakeFetch() {
    modelCalls += 1;
    const text = titleReplies.shift();
    if (text === undefined) {
      throw new Error("the test scripted no reply for this call");
    }
    return openaiResponse(text);
  }
  globalThis.fetch = Object.assign(fakeFetch, {
    preconnect: realFetch.preconnect,
  });
});

afterAll(() => {
  globalThis.fetch = realFetch;
  if (savedKey === undefined) {
    delete process.env.OPENAI_API_KEY;
  } else {
    process.env.OPENAI_API_KEY = savedKey;
  }
});

beforeEach(async () => {
  titleReplies = [];
  modelCalls = 0;
  setPaymentsService(createFakePolar(1_000).service);
  await prisma.session.deleteMany();
});

function request(
  path: string,
  {
    method = "POST",
    body,
    user = USER,
  }: {
    method?: string;
    body?: object;
    user?: string;
  } = {},
) {
  return app.request(path, {
    method,
    headers: { "content-type": "application/json", "x-user": user },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const START = Date.parse("2026-12-20T10:00:00Z");

/** A stored message `seconds` after the session's first. */
function message(
  id: string,
  role: "user" | "assistant" | "system",
  text: string,
  seconds: number,
  metadata?: object,
) {
  return {
    id,
    role,
    mode: "build",
    createdAt: new Date(START + seconds * 1000),
    payload: {
      id,
      role,
      parts: [{ type: "text", text }],
      ...(metadata === undefined ? {} : { metadata }),
    },
  } as const;
}

const USAGE = {
  inputTokens: 10,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 5,
  reasoningTokens: 0,
  costUsd: 0.001,
};

/** Two turns, the second after a compaction that keeps the first's reply. */
async function sessionWithHistory(id = "parent", title: string | null = null) {
  await prisma.session.create({
    data: {
      id,
      userId: USER,
      title,
      messages: {
        create: [
          message("u1", "user", "Fix the login redirect", 0),
          message("a1", "assistant", "Fixed it", 4, {
            usage: USAGE,
            contextTokens: 15,
            compactionId: null,
          }),
          message("c1", "system", "Summary of the login fix", 5, {
            usage: USAGE,
            contextTokens: 8,
            compactionId: "c1",
            compaction: { keepFrom: { messageId: "a1", offset: 0 } },
          }),
          message("u2", "user", "Now add a test", 6),
          message("a2", "assistant", "Added one", 9, {
            usage: USAGE,
            contextTokens: 20,
            compactionId: "c1",
          }),
        ],
      },
    },
  });
}

const storedSchema = z.object({
  id: z.string(),
  metadata: z
    .object({
      compactionId: z.string().nullable(),
      compaction: z
        .object({ keepFrom: z.object({ messageId: z.string() }) })
        .optional(),
    })
    .optional(),
});

async function forkOf(body: object = {}) {
  const res = await request("/sessions/parent/fork", { body });
  expect(res.status).toBe(201);
  const { id } = z.object({ id: z.string() }).parse(await res.json());
  const messages = await prisma.message.findMany({
    where: { sessionId: id },
    orderBy: { createdAt: "asc" },
  });
  return { id, messages };
}

test("a fork copies the whole history, under new ids that still point at each other", async () => {
  await sessionWithHistory();

  const { id, messages } = await forkOf();

  expect(messages.map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "system",
    "user",
    "assistant",
  ]);
  const payloads = messages.map(({ payload }) => storedSchema.parse(payload));
  const ids = payloads.map((payload) => payload.id);
  expect(messages.map((row) => row.id)).toEqual(ids);
  expect(ids).not.toContain("u1");
  const [, reply, compaction, , lastReply] = payloads;
  expect(compaction?.metadata?.compaction?.keepFrom.messageId).toBe(reply?.id);
  expect(compaction?.metadata?.compactionId).toBe(compaction?.id);
  expect(lastReply?.metadata?.compactionId).toBe(compaction?.id);
  expect(messages[1]?.createdAt).toEqual(new Date(START + 4000));

  const fork = await prisma.session.findUniqueOrThrow({ where: { id } });
  expect(fork).toMatchObject({
    parentId: "parent",
    title: "Fix the login redirect (fork)",
    userId: USER,
  });
  // The original is untouched.
  expect(await prisma.message.count({ where: { sessionId: "parent" } })).toBe(
    5,
  );
});

test("a fork up to a message ends with the reply to it", async () => {
  await sessionWithHistory("parent", "Login fix");

  const { id, messages } = await forkOf({ upToMessageId: "u1" });

  // The compaction came before the next message, so it is part of the turn.
  expect(messages.map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "system",
  ]);
  expect(
    await prisma.session.findUniqueOrThrow({ where: { id } }),
  ).toMatchObject({ title: "Login fix (fork)" });
});

test("a fork needs one of the user's own messages, in their own session", async () => {
  await sessionWithHistory();

  expect(
    (await request("/sessions/parent/fork", { body: { upToMessageId: "a1" } }))
      .status,
  ).toBe(404);
  expect(
    (await request("/sessions/parent/fork", { body: {}, user: "user_2" }))
      .status,
  ).toBe(404);
  expect(await prisma.session.count()).toBe(1);
});

test("a session is renamed, and its messages deleted, by its own user only", async () => {
  await sessionWithHistory();
  const { id: forkId } = await forkOf();

  expect(
    (
      await request("/sessions/parent", {
        method: "PATCH",
        body: { title: "Mine" },
        user: "user_2",
      })
    ).status,
  ).toBe(404);
  const renamed = await request("/sessions/parent", {
    method: "PATCH",
    body: { title: "  Login redirect  " },
  });
  expect(await renamed.json()).toEqual({ title: "Login redirect" });
  expect(
    (
      await request("/sessions/parent", {
        method: "PATCH",
        body: { title: " " },
      })
    ).status,
  ).toBe(400);

  expect(
    (await request("/sessions/parent", { method: "DELETE", user: "user_2" }))
      .status,
  ).toBe(404);
  expect((await request("/sessions/parent", { method: "DELETE" })).status).toBe(
    200,
  );
  expect(await prisma.message.count({ where: { sessionId: "parent" } })).toBe(
    0,
  );
  // The row stays, for the usage it may still owe, but not its title, which
  // came from the conversation. Its fork stays too.
  expect(
    await prisma.session.findUniqueOrThrow({ where: { id: "parent" } }),
  ).toMatchObject({ deletedAt: expect.any(Date), title: null });
  expect(
    await prisma.session.findUniqueOrThrow({ where: { id: forkId } }),
  ).toMatchObject({ parentId: "parent", deletedAt: null });
});

const titleSchema = z.object({ title: z.string().nullable() });

test("the cheap model names a session after its first turn, once, and is paid for", async () => {
  await sessionWithHistory();
  titleReplies = ['"Fix the login redirect."'];

  const first = await request("/sessions/parent/title");
  expect(titleSchema.parse(await first.json())).toEqual({
    title: "Fix the login redirect",
  });
  // Asking again is free: the session has its title.
  const again = await request("/sessions/parent/title");
  expect(titleSchema.parse(await again.json()).title).toBe(
    "Fix the login redirect",
  );

  expect(modelCalls).toBe(1);
  expect(
    await prisma.usageRecord.findMany({
      where: { sessionId: "parent" },
      select: { kind: true, model: true, turnId: true },
    }),
  ).toEqual([{ kind: "title", model: "gpt-6-luna", turnId: null }]);
});

test("a title the user gave is kept, and costs nothing", async () => {
  await sessionWithHistory("parent", "My own name");

  const res = await request("/sessions/parent/title");

  expect(titleSchema.parse(await res.json()).title).toBe("My own name");
  expect(modelCalls).toBe(0);
});

test("a session with nothing written in it gets no title", async () => {
  await prisma.session.create({ data: { id: "empty", userId: USER } });

  const res = await request("/sessions/empty/title");

  expect(titleSchema.parse(await res.json()).title).toBeNull();
  expect(modelCalls).toBe(0);
});
