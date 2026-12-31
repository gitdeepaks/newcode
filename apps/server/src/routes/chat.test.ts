import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestDatabase } from "@newcode/db/testing";
import { Hono } from "hono";
import {
  AGENT_HEADER,
  type AgentDefinition,
  BEHIND_HEADER,
  type Checks,
  type CodingModelId,
  type Mode,
  parseChatError,
} from "newcode-ai";
import {
  createFileReads,
  createRunTool,
  validateCodingAgentMessages,
} from "newcode-ai/client";
import {
  cutOffToolCall,
  refusedRequest,
  streamedReply,
  unfinishedReply,
} from "newcode-ai/testing";
import { z } from "zod";
import type { AuthVariables } from "../middleware/auth";
import { createFakePolar } from "../testing/fake-polar";
import { until } from "../testing/until";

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

const providerRequestSchema = z.object({
  max_tokens: z.number(),
  messages: z.unknown().transform((messages) => JSON.stringify(messages)),
  // Other providers and calls send none, or another shape.
  system: z.unknown().transform((system) => JSON.stringify(system) ?? ""),
  model: z.string().default(""),
  tools: z
    .array(z.object({ name: z.string() }))
    .default([])
    .transform((tools) => tools.map(({ name }) => name)),
});

type Reply = (init: RequestInit | undefined) => Response | Promise<Response>;
let replies: Reply[] = [];
let modelCalls = 0;
/** What the last call to the provider sent. */
let lastRequest: z.output<typeof providerRequestSchema>;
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
    lastRequest = providerRequestSchema.parse(JSON.parse(String(init?.body)));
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

/** An answer that is already in the session. */
function answered(id: string) {
  return { id, role: "assistant", parts: [{ type: "text", text: "Done" }] };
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
    mode = "build",
    agent,
    ...options
  }: {
    modelId?: CodingModelId;
    mode?: Mode;
    agent?: object;
    signal?: AbortSignal;
  } = {},
) {
  return post(
    `/chat/${sessionId}`,
    { messages, mode, modelId, ...(agent === undefined ? {} : { agent }) },
    options,
  );
}

/** The parts of a stored message, as the CLI would send them back. */
const partsOf = z.object({ parts: z.array(z.unknown()) }).parse;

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
  // Each: 10,000 × $2/M + 1,000 × $10/M = $0.03. Five: $0.15, sold for $0.30.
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
      credits: 15,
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

/** What the CLI answers for an edit to a file that wasn't read. */
async function refusedEdit(content: string): Promise<string> {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "newcode-chat-"));
  try {
    await Bun.write(join(workspaceRoot, "a.ts"), content);
    const runTool = createRunTool({
      workspaceRoot,
      mode: "build",
      sandbox: { isOn: false, reason: "tests" },
      reads: createFileReads(),
    });
    const refused: unknown = await runTool("write_file", {
      path: "a.ts",
      content: "new",
    }).catch((error: unknown) => error);
    return refused instanceof Error ? refused.message : "";
  } finally {
    await rm(workspaceRoot, { recursive: true });
  }
}

test("the model gets the file of a refused edit, and it isn't stored", async () => {
  replies = [readsFile(1, 100, 10), says(100, 10)];
  const replyId = await readReply(await chat([user("u1")]));
  const input = { path: "a.ts", content: "new" };
  const refused = {
    type: "tool-write_file",
    toolCallId: "call_1",
    state: "output-error",
    input,
    errorText: await refusedEdit("the user's text"),
  };

  await readReply(
    await chat([
      user("u1"),
      {
        id: replyId,
        role: "assistant",
        parts: [{ type: "step-start" }, refused],
      },
    ]),
  );

  expect(lastRequest.messages).toContain("the user's text");
  const { parts } = partsOf(await storedReply(replyId));
  expect(parts).toContainEqual({
    ...refused,
    errorText: "You hadn't read a.ts yet. Nothing was changed.",
  });
  expect(JSON.stringify(parts)).not.toContain("the user's text");
});

test("the model reads the CLI's warning about a repeated call, after the result", async () => {
  replies = [readsFile(1, 100, 10), says(100, 10)];
  const replyId = await readReply(await chat([user("u1")]));
  const { parts, ...reply } = replyWithToolResults(replyId, 1);
  const warned = parts.map((part) =>
    "output" in part
      ? { ...part, output: { ...part.output, repeatWarning: "Third time." } }
      : part,
  );

  await readReply(await chat([user("u1"), { ...reply, parts: warned }]));

  expect(lastRequest.messages).toContain("x\\n\\nThird time.");
});

test("a call of a tool that isn't there fails with the reason, not with JSON", async () => {
  replies = [
    () =>
      streamedReply(
        { tool: "sudo", toolCallId: "call_1", input: {} },
        { input: 100, output: 10 },
      ),
    says(100, 10),
  ];
  const res = await chat([user("m1")]);
  const chunks = (await res.text())
    .split("\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => JSON.parse(line.slice("data: ".length)));
  const failed = chunks.find(({ type }) => type === "tool-input-error");
  expect(failed.errorText).toStartWith(
    "Model tried to call unavailable tool 'sudo'.",
  );
});

test("a window that misses what another one sent is told so", async () => {
  replies = [says(100, 10), says(100, 10), says(100, 10), says(100, 10)];
  const first = await chat([user("m1")]);
  expect(first.headers.get(BEHIND_HEADER)).toBeNull();
  const reply = {
    id: await readReply(first),
    role: "assistant",
    parts: [{ type: "text", text: "Done" }],
  };

  // The other window goes on, and this one doesn't know.
  const other = await chat([user("m1"), reply, user("m2")]);
  expect(other.headers.get(BEHIND_HEADER)).toBeNull();
  await readReply(other);
  const behind = await chat([user("m1"), reply, user("m3")]);
  expect(behind.headers.get(BEHIND_HEADER)).toBe("1");
  await readReply(behind);
});

test("a window that misses only a reply is told so too", async () => {
  replies = [says(100, 10), says(100, 10)];
  // Opened while the reply ran, or its connection broke off before it came.
  await readReply(await chat([user("m1")]));

  const behind = await chat([user("m1"), user("m2")]);
  expect(behind.headers.get(BEHIND_HEADER)).toBe("1");
  await readReply(behind);
});

test("a window that stopped a reply before its first word misses nothing", async () => {
  replies = [says(100, 10), says(100, 10)];
  const id = await readReply(await chat([user("m1")]));

  // It knows of the reply, and has nothing of it.
  const next = await chat([
    user("m1"),
    { id, role: "assistant", parts: [] },
    user("m2"),
  ]);
  expect(next.headers.get(BEHIND_HEADER)).toBeNull();
  await readReply(next);
});

test("the start of a reply that was stopped before it reached the window is nothing missed", async () => {
  const abort = new AbortController();
  replies = [
    (init) => unfinishedReply("Some words", init?.signal),
    says(100, 10),
  ];
  const stopped = await chat([user("m1")], { signal: abort.signal });
  await stopped.body?.getReader().read();
  await Bun.sleep(50);
  abort.abort();
  const isStored = async () =>
    (await prisma.message.count({ where: { sessionId } })) === 2;
  while (!(await isStored())) {
    await Bun.sleep(10);
  }

  const next = await chat([user("m1"), user("m2")]);

  expect(next.headers.get(BEHIND_HEADER)).toBeNull();
  await readReply(next);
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

test("a message that the model refused isn't in the history", async () => {
  const history = async () => {
    const res = await app.request(`/sessions/${sessionId}/messages`);
    const { messages } = z
      .object({
        messages: z.array(z.object({ payload: z.object({ id: z.string() }) })),
      })
      .parse(await res.json());
    return messages.map(({ payload }) => payload.id);
  };
  replies = [says(100, 10), refusedRequest, says(100, 10)];

  const first = await readReply(await chat([user("u1")]));
  const answered = [
    user("u1"),
    { id: first, role: "assistant", parts: [{ type: "text", text: "Done" }] },
  ];
  const refused = await chat([...answered, user("u2", "Second")]);
  expect(refused.status).toBe(500);
  expect(await history()).toEqual(["u1", first]);

  // The CLI gives the text back to the user, who sends it again.
  const third = await readReply(
    await chat([...answered, user("u3", "Second again")]),
  );
  expect(await history()).toEqual(["u1", first, "u3", third]);
});

test("a message stays when the model refuses to go on with its turn", async () => {
  replies = [readsFile(1, 100, 10), refusedRequest];
  const replyId = await readReply(await chat([user("u1")]));

  const res = await chat([user("u1"), replyWithToolResults(replyId, 1)]);

  expect(res.status).toBe(500);
  expect(await prisma.message.count({ where: { id: "u1" } })).toBe(1);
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
  await until(() => polar.events.length > 0);

  const records = await prisma.usageRecord.findMany({
    orderBy: { createdAt: "asc" },
    select: { estimated: true, outputTokens: true },
  });
  expect(records).toEqual([
    { estimated: false, outputTokens: 1_000 },
    { estimated: true, outputTokens: 1_000 },
  ]);
  // $0.21, plus 1,000 × $10/M = $0.01 for the text, plus a little input:
  // sold for just over 22 credits.
  expect(polar.events.map(({ credits }) => credits)).toEqual([23]);
});

test("a turn abandoned during a tool is charged when the next one starts", async () => {
  // 10,000 × $2/M = $0.02 and 10 × $10/M, sold for just over 2 credits.
  replies = [readsFile(1, 10_000, 10), says(1_000, 10)];
  await readReply(await chat([user("u1")]));
  expect(polar.events).toEqual([]);

  await readReply(await chat([user("u1"), user("u2")]));

  expect(
    polar.events.map(({ eventId, credits }) => [eventId, credits]),
  ).toEqual([
    ["u1:0", 3],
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

  // 6,000 × $2/M = $0.012, and $0.01 for the suggestion: $0.022, sold for 2.2 credits.
  replies = [refusedRequest, says(6_000, 0)];
  await chat([user("u1")]);
  await Bun.sleep(100);
  expect(polar.events).toEqual([]);
  await readReply(await chat([user("u2")]));

  expect(polar.events.map(({ credits }) => credits)).toEqual([3]);
});

test("a summary that can't be read is paid for by the next turn", async () => {
  // 80,000 × $0.1/M + 4,000 × $0.5/M = $0.01.
  replies = [
    () =>
      Response.json({
        id: "msg_summary",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: "Sorry, I can't do that." }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 80_000, output_tokens: 4_000 },
      }),
    // 6,000 × $2/M = $0.012.
    says(6_000, 0),
  ];
  const history = [user("u1", "x".repeat(200_000)), answered("r1"), user("u2")];

  const res = await post(`/chat/${sessionId}/compact`, {
    messages: history,
    mode: "build",
    modelId: "claude-sonnet-5-5",
  });
  expect(res.ok).toBe(false);
  expect(
    await prisma.usageRecord.findMany({
      where: { sessionId },
      select: { kind: true, inputTokens: true, turnId: true },
    }),
  ).toEqual([{ kind: "compaction", inputTokens: 80_000, turnId: null }]);

  await readReply(await chat([user("u3")]));
  // $0.022, sold for 2.2 credits.
  expect(polar.events.map(({ credits }) => credits)).toEqual([3]);
});

test("the last credit can be spent, though a title isn't paid for yet", async () => {
  const { recordSideUsage } = await import("../lib/billing");
  await prisma.$transaction((db) =>
    recordSideUsage(db, sessionId, "title", {
      modelId: "gpt-6-luna",
      usage: {
        inputTokens: 1_000,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        // A tenth of a credit.
        costUsd: 0.001,
      },
    }),
  );
  polar.setGranted(1);
  expect(await (await app.request("/payments/balance")).json()).toMatchObject({
    spendableCredits: 0.9,
  });

  replies = [says(1_000, 10)];
  await readReply(await chat([user("u1")], { modelId: "claude-haiku-5-5" }));

  // Together no more than there is.
  expect(polar.events.map(({ credits }) => credits)).toEqual([1]);
});

test("starting a turn takes credits for a short reply, and says so", async () => {
  // About 7,020 tokens × $2.50/M + 8,000 × $10/M = $0.09: just over 9 credits.
  polar.setGranted(9);

  const res = await chat([user("u1")]);

  expect(res.status).toBe(402);
  expect(await res.json()).toMatchObject({
    kind: "insufficient_credits",
    requiredCredits: 10,
    remainingCredits: 9,
  });
  expect(modelCalls).toBe(0);
  replies = [says(1_000, 10)];
  await readReply(await chat([user("u1")], { modelId: "claude-haiku-5-5" }));
});

test("the balance sets how long a reply can get", async () => {
  // 10 credits buy $0.10 of Sonnet. Less about $0.018 for what is sent, the
  // rest pays for just over 8,200 tokens.
  polar.setGranted(10);
  replies = [says(1_000, 10)];
  await readReply(await chat([user("u1")]));
  expect(lastRequest.max_tokens).toBeGreaterThanOrEqual(8_200);
  expect(lastRequest.max_tokens).toBeLessThan(8_300);

  polar.setGranted(1_000);
  replies = [says(1_000, 10)];
  await readReply(await chat([user("u1"), user("u2")]));
  expect(lastRequest.max_tokens).toBe(128_000);
});

test("a file edit cut off by the balance ends the turn, and is marked", async () => {
  polar.setGranted(10);
  // 4,000 × $2/M + 8,900 × $10/M = $0.097: 9.7 credits, inside the balance.
  replies = [
    () =>
      cutOffToolCall("write_file", '{"path":"a.ts","content":"const', {
        input: 4_000,
        output: 8_900,
      }),
  ];

  const replyId = await readReply(await chat([user("u1")]));

  const stored = await prisma.message.findUniqueOrThrow({
    where: { id: replyId },
  });
  expect(stored.payload).toMatchObject({
    metadata: { cutOffBy: "balance", sessionCredits: 10 },
  });
  expect(partsOf(stored.payload).parts.at(-1)).toMatchObject({
    type: "tool-write_file",
    state: "input-streaming",
  });
  expect(modelCalls).toBe(1);
  expect(polar.events.map(({ credits }) => credits)).toEqual([10]);

  // After a top-up, the session carries on.
  polar.setGranted(1_000);
  replies = [says(1_000, 10)];
  await readReply(
    await chat([
      user("u1"),
      { id: replyId, role: "assistant", ...partsOf(stored.payload) },
      user("u2", "Continue"),
    ]),
  );
});

test("a turn under way goes on with few credits, until they run out", async () => {
  polar.setGranted(45);
  // 200,000 × $2/M = $0.40 = 40 credits, then 20,000 × $2/M = 4 credits.
  replies = [readsFile(1, 200_000, 0), readsFile(2, 20_000, 0)];
  let replyId = await readReply(await chat([user("u1")]));
  replyId = await readReply(
    await chat([user("u1"), replyWithToolResults(replyId, 1)]),
  );
  // 5 credits, less what is sent.
  expect(lastRequest.max_tokens).toBeLessThan(4_000);

  const res = await chat([user("u1"), replyWithToolResults(replyId, 2)]);

  expect(res.status).toBe(402);
  expect(modelCalls).toBe(2);
  // Stopped for good, so what it used is charged: never more than there was.
  expect(polar.events.map(({ credits }) => credits)).toEqual([44]);
});

test("the balance leaves out what is used but not charged yet", async () => {
  // 10,000 × $2/M = $0.02 = 2 credits, for a turn still waiting on a tool.
  replies = [readsFile(1, 10_000, 0)];
  await readReply(await chat([user("u1")]));

  const res = await app.request("/payments/balance");

  expect(await res.json()).toMatchObject({
    remaining: 1_000,
    spendableCredits: 998,
  });
});

test("the model is told when the new message switches mode", async () => {
  replies = [says(1_000, 10), says(1_000, 10)];
  await readReply(await chat([user("u1")]));

  await readReply(await chat([user("u1"), user("u2")], { mode: "plan" }));

  expect(lastRequest.messages).toMatch(/plan mode/i);
});

test("the model is told what the user undid", async () => {
  replies = [says(1_000, 10)];
  const none = { paths: [], total: 0 };
  function undid(restored: unknown) {
    const data = { restored, deleted: none, kept: none };
    return {
      id: "u1",
      role: "user",
      parts: [
        { type: "data-undo", data },
        { type: "text", text: "Go" },
      ],
    };
  }

  await readReply(await chat([undid({ paths: ["src/a.ts"], total: 1 })]));

  expect(lastRequest.messages).toMatch(/undid file changes.*src\/a\.ts/s);
  expect((await chat([undid("everything")])).status).toBe(400);
});

test("a session refuses turns past its budget until it is raised", async () => {
  const budget = `/sessions/${sessionId}/budget`;
  expect(
    (await post(budget, { budgetCredits: 10 }, { method: "PUT" })).status,
  ).toBe(200);
  // 50,000 × $2/M = $0.10 = 10 credits.
  replies = [says(50_000, 0), says(50_000, 0)];
  await readReply(await chat([user("u1")]));

  const refused = await chat([user("u2")]);
  expect(refused.status).toBe(402);
  expect(await refused.json()).toMatchObject({
    kind: "budget_exceeded",
    budgetCredits: 10,
    spentCredits: 10,
  });

  await post(budget, { budgetCredits: 20 }, { method: "PUT" });
  await readReply(await chat([user("u2")]));
  const spent = await app.request(budget);
  expect(await spent.json()).toEqual({ budgetCredits: 20, spentCredits: 20 });
});

const failedChecks: Checks = {
  runs: [
    {
      kind: "test",
      command: "bun run test",
      folder: "",
      outcome: "failed",
      tests: { passed: 1, failed: 1, skipped: 0 },
      problems: 1,
      before: null,
      output: "(fail) adds",
      changed: { paths: [], total: 0 },
      changesKnown: true,
    },
  ],
  missing: [],
  notRun: null,
  mayHaveMissed: false,
  sentBack: true,
  sessionCredits: 10,
};

async function storedReply(id: string) {
  const { payload } = await prisma.message.findUniqueOrThrow({ where: { id } });
  return payload;
}

/** Stores a failed check with a reply, as the CLI does, and gives it back. */
async function storeFailedChecks(replyId: string) {
  const path = `/sessions/${sessionId}/messages/${replyId}/checks`;
  expect((await post(path, failedChecks)).status).toBe(200);
  return storedReply(replyId);
}

test("a fix round goes on in the same reply, and counts as the same turn", async () => {
  // 50,000 × $2/M = $0.10 = 10 credits, each.
  replies = [says(50_000, 0), says(50_000, 0)];
  const replyId = await readReply(await chat([user("u1")]));
  const reply = await storeFailedChecks(replyId);

  expect(await readReply(await chat([user("u1"), Object(reply)]))).toBe(
    replyId,
  );

  expect(lastRequest.messages).toContain("(fail) adds");
  const { parts } = partsOf(await storedReply(replyId));
  expect(parts).toContainEqual({ type: "data-checks", data: failedChecks });
  expect(JSON.stringify(parts)).toMatch(/Done.*data-checks.*Done/);
  expect(await prisma.turn.findMany()).toMatchObject([
    { id: "u1", credits: 20, chargedCredits: 20 },
  ]);
  expect(polar.events).toMatchObject([
    { eventId: "u1:0", credits: 10 },
    { eventId: "u1:10", credits: 10 },
  ]);
});

/** What Polar was told, added up, next to what the calls really cost. */
async function reportedAndRealUsage() {
  const { _sum: real } = await prisma.usageRecord.aggregate({
    _sum: { costUsd: true, inputTokens: true, outputTokens: true },
  });
  const reported = (name: string) =>
    polar.events.reduce(
      (total, { metadata }) => total + Number(metadata?.[name]),
      0,
    );
  return {
    reported: {
      costUsd: reported("costUsd").toFixed(6),
      inputTokens: reported("inputTokens"),
      outputTokens: reported("outputTokens"),
    },
    real: {
      costUsd: Number(real.costUsd).toFixed(6),
      inputTokens: Number(real.inputTokens),
      outputTokens: Number(real.outputTokens),
    },
  };
}

/** Has the model answer, then once more per fix round, all in turn `u1`. */
async function runTurnWithFixRounds(scripted: Reply[]) {
  replies = scripted;
  const rounds = scripted.length - 1;
  const replyId = await readReply(await chat([user("u1")]));
  for (let round = 0; round < rounds; round += 1) {
    const reply = Object(await storeFailedChecks(replyId));
    await readReply(await chat([user("u1"), reply]));
  }
}

test("each charge of a turn with fix rounds reports only its own part", async () => {
  // $0.10, then $0.05 and $0.03: at 1 cent of cost a credit, 10, 5 and 3.
  await runTurnWithFixRounds([
    says(50_000, 0),
    says(20_000, 1_000),
    says(10_000, 1_000),
  ]);

  expect(
    polar.events.map(({ eventId, credits, metadata }) => [
      eventId,
      credits,
      metadata?.costUsd,
      metadata?.inputTokens,
      metadata?.outputTokens,
    ]),
  ).toEqual([
    ["u1:0", 10, 0.1, 50_000, 0],
    ["u1:10", 5, 0.05, 20_000, 1_000],
    ["u1:15", 3, 0.03, 10_000, 1_000],
  ]);
  const { reported, real } = await reportedAndRealUsage();
  expect(reported).toEqual(real);
});

test("a fix round too cheap for a credit still reports its cost, for free", async () => {
  // $0.015, $0.002, $0.002 and $0.002: 2 credits, and a third only at the end.
  await runTurnWithFixRounds([
    says(7_500, 0),
    says(1_000, 0),
    says(1_000, 0),
    says(1_000, 0),
  ]);

  expect(polar.events.map(({ credits }) => credits)).toEqual([2, 0, 0, 1]);
  expect(new Set(polar.events.map(({ eventId }) => eventId)).size).toBe(4);
  const { reported, real } = await reportedAndRealUsage();
  expect(reported).toEqual(real);
});

test("a fix round Polar missed is reported once, with the next turn", async () => {
  replies = [says(7_500, 0), says(1_000, 0), says(50_000, 0)];
  const replyId = await readReply(await chat([user("u1")]));
  const reply = Object(await storeFailedChecks(replyId));
  polar.setDown(true);
  await readReply(await chat([user("u1"), reply]));
  expect(polar.events).toHaveLength(1);

  polar.setDown(false);
  await readReply(await chat([user("u2")]));

  expect(polar.events.map(({ credits }) => credits)).toEqual([2, 0, 10]);
  const { reported, real } = await reportedAndRealUsage();
  expect(reported).toEqual(real);
});

test("a fix round doesn't start once the budget is spent, until it is raised", async () => {
  const budget = `/sessions/${sessionId}/budget`;
  await post(budget, { budgetCredits: 10 }, { method: "PUT" });
  replies = [says(50_000, 0), says(50_000, 0)];
  const replyId = await readReply(await chat([user("u1")]));
  const reply = Object(await storeFailedChecks(replyId));

  const refused = await chat([user("u1"), reply]);
  expect(refused.status).toBe(402);
  expect(await refused.json()).toMatchObject({ kind: "budget_exceeded" });
  expect(modelCalls).toBe(1);

  await post(budget, { budgetCredits: 20 }, { method: "PUT" });
  await readReply(await chat([user("u1"), reply]));
  expect(modelCalls).toBe(2);
});

test("a check's result is stored only with one's own reply", async () => {
  const other = await prisma.session.create({ data: { userId: "user_2" } });
  const payload = { id: "a2", role: "assistant", parts: [] };
  await prisma.message.create({
    data: {
      id: "a2",
      sessionId: other.id,
      role: "assistant",
      mode: "build",
      payload,
    },
  });
  replies = [says(1_000, 10)];
  await readReply(await chat([user("u1")]));

  for (const path of [
    `/sessions/${other.id}/messages/a2/checks`,
    `/sessions/${sessionId}/messages/a2/checks`,
    `/sessions/${sessionId}/messages/u1/checks`,
  ]) {
    expect((await post(path, failedChecks)).status).toBe(404);
  }
  expect(await storedReply("a2")).toEqual(payload);
});

test("the model hears that the CLI runs the checks only if it does", async () => {
  replies = [says(1_000, 10), says(1_000, 10)];
  const body = { mode: "build", modelId: "claude-sonnet-5-5" };
  const messages = [user("u1")];

  // As an older CLI sends it.
  await readReply(await post(`/chat/${sessionId}`, { ...body, messages }));
  expect(lastRequest.system).toContain("Verify after you edit.");

  await readReply(
    await post(`/chat/${sessionId}`, { ...body, messages, runsChecks: true }),
  );
  expect(lastRequest.system).toContain("newcode runs them itself");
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

test("usage reports the week's credits by model and by session", async () => {
  // 10,000 × $2/M = $0.02 on Sonnet = 2 credits; $0.001 on Haiku = 1.
  replies = [says(10_000, 0), says(10_000, 0)];
  await readReply(await chat([user("u1", "Fix the bug")]));
  await readReply(await chat([user("u2")], { modelId: "claude-haiku-5-5" }));
  await prisma.turn.create({
    data: {
      id: "last-week",
      sessionId,
      mode: "build",
      model: "claude-sonnet-5-5",
      credits: 99,
      chargedCredits: 99,
      createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000),
    },
  });

  const res = await app.request("/payments/usage");

  expect(await res.json()).toMatchObject({
    granted: 1_000,
    used: 3,
    recent: {
      days: 7,
      totalCredits: 3,
      models: [
        { label: "Claude Sonnet 5.5", credits: 2 },
        { label: "Claude Haiku 5.5", credits: 1 },
      ],
      sessions: [{ id: sessionId, title: "Fix the bug", credits: 3 }],
    },
  });
});

test("the session list leaves out sessions nobody wrote in", async () => {
  await prisma.session.create({ data: { id: "empty", userId: USER } });
  await prisma.session.create({
    data: {
      id: "used",
      userId: USER,
      messages: {
        create: {
          id: "first-prompt",
          role: "user",
          mode: "build",
          payload: {
            id: "first-prompt",
            role: "user",
            parts: [{ type: "text", text: "Fix the bug" }],
          },
        },
      },
    },
  });

  const { sessions } = z
    .object({ sessions: z.array(z.object({ id: z.string() })) })
    .parse(await (await app.request("/sessions")).json());
  const ids = sessions.map(({ id }) => id);

  expect(ids).toContain("used");
  expect(ids).not.toContain("empty");
});

test("a reply is stored with its mode, model and duration, and loads as the CLI reads it", async () => {
  replies = [says(100, 10)];
  await readReply(await chat([user("u1")], { mode: "plan" }));

  const { messages } = z
    .object({ messages: z.array(z.object({ payload: z.unknown() })) })
    .parse(await (await app.request(`/sessions/${sessionId}/messages`)).json());
  const [, reply] = await validateCodingAgentMessages(
    messages.map(({ payload }) => payload),
  );

  expect(reply?.metadata).toMatchObject({
    mode: "plan",
    modelId: "claude-sonnet-5-5",
    durationMs: expect.any(Number),
  });
});

// Agents from files --------------------------------------------------------

const REVIEWER: AgentDefinition = {
  name: "reviewer",
  description: "Reviews changes",
  use: "all",
  tools: ["read_file", "grep"],
  model: null,
  limits: {},
  prompt: "You look only for bugs. OKAPI.",
};
const reviewer = (change: object = {}, source = "project") => ({
  kind: "custom",
  source,
  definition: { ...REVIEWER, ...change },
});

test("an agent from a file works with its own prompt and tools, and each call is on record", async () => {
  replies = [readsFile(1, 10_000, 1_000), says(10_000, 1_000)];
  const agent = reviewer();
  const res = await chat([user("u1")], { agent });
  expect(res.headers.get(AGENT_HEADER)).toBe("reviewer");
  const replyId = await readReply(res);
  expect(lastRequest.system).toContain("OKAPI");
  expect(lastRequest.system).not.toContain("Current mode");
  expect(lastRequest.tools).toEqual(["read_file", "grep"]);

  const { parts } = replyWithToolResults(replyId, 1);
  await readReply(
    await chat([user("u1"), { id: replyId, role: "assistant", parts }], {
      agent,
    }),
  );

  const records = await prisma.usageRecord.findMany({ where: { sessionId } });
  expect(records).toHaveLength(2);
  // It has none of build's tools, so its work counts as plan's.
  expect(polar.events).toMatchObject([
    { credits: 6, metadata: { mode: "plan", modelId: "claude-sonnet-5-5" } },
  ]);
  const stored = await prisma.message.findFirst({ where: { id: replyId } });
  expect(stored?.payload).toMatchObject({
    metadata: { agent: "reviewer", mode: "plan" },
  });
});

test("the request's mode counts for nothing beside an agent's tools", async () => {
  replies = [says(100, 10)];
  const bash = reviewer({ tools: ["read_file", "bash"] });
  await readReply(await chat([user("u1")], { mode: "plan", agent: bash }));
  expect(lastRequest.tools).toEqual(["read_file", "bash"]);
  const turn = await prisma.turn.findFirst({ where: { id: "u1" } });
  expect(turn?.mode).toBe("build");
});

// Attack 12: what a CLI that was changed by hand could send.
test.each([
  ["a tool there isn't", { tools: ["read_file", "sudo"] }],
  ["no tools", { tools: [] }],
  ["a prompt over the limit", { prompt: "x".repeat(12_001) }],
  ["a permission", { permission: "allow" }],
  ["a name with a line break", { name: "a\nb" }],
])("an agent with %s is refused, and no model is asked", async (_, change) => {
  const res = await chat([user("u1")], { agent: reviewer(change) });
  expect(res.status).toBe(400);
  expect(modelCalls).toBe(0);
});

// Attack 15, on the server.
test("a project's agent can't choose a dearer model, the user's own can", async () => {
  const model = "claude-opus-5-5";
  replies = [says(100, 10), says(100, 10)];
  await readReply(
    await chat([user("u1")], {
      modelId: "claude-haiku-5-5",
      agent: reviewer({ model }),
    }),
  );
  expect(lastRequest.model).toBe("claude-haiku-5-5");
  await readReply(
    await chat([user("u2")], {
      modelId: "claude-haiku-5-5",
      agent: reviewer({ model }, "user"),
    }),
  );
  expect(lastRequest.model).toBe(model);
  const used = await prisma.usageRecord.findMany({
    where: { sessionId },
    orderBy: { createdAt: "asc" },
    select: { model: true },
  });
  expect(used.map(({ model }) => model)).toEqual(["claude-haiku-5-5", model]);
});

// Attack 16.
test("a huge prompt leaves less for the reply, and can't overdraw", async () => {
  polar = createFakePolar(20);
  setPaymentsService(polar.service);
  replies = [says(100, 10), says(100, 10)];
  await readReply(await chat([user("u1")], { agent: reviewer() }));
  const usual = lastRequest.max_tokens;
  await readReply(
    await chat([user("u2")], {
      agent: reviewer({ prompt: "x".repeat(12_000) }),
    }),
  );
  // 12,000 characters are counted as 5,100 tokens at $2/M, and a token of
  // the reply costs five times that.
  expect(usual - lastRequest.max_tokens).toBeGreaterThan(900);
});

test("the model is told when an agent takes over, and when it is gone", async () => {
  replies = [says(100, 10), says(100, 10), says(100, 10)];
  const first = await readReply(await chat([user("u1")]));
  const answer = (id: string, agent?: string) => ({
    id,
    role: "assistant",
    parts: [{ type: "text", text: "Done" }],
    metadata: {
      usage: {
        inputTokens: 1,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 1,
        reasoningTokens: 0,
        costUsd: 0,
      },
      contextTokens: 1,
      compactionId: null,
      ...(agent === undefined ? {} : { agent }),
    },
  });
  const upToU2 = [user("u1"), answer(first), user("u2")];
  const second = await readReply(await chat(upToU2, { agent: reviewer() }));
  expect(lastRequest.messages).toContain(
    'from Build mode to the agent \\"reviewer\\"',
  );
  await readReply(
    await chat([...upToU2, answer(second, "reviewer"), user("u3")]),
  );
  expect(lastRequest.messages).toContain(
    'from the agent \\"reviewer\\" to Build mode',
  );
});

test("a request without an agent has no header, and today's prompt", async () => {
  replies = [says(100, 10)];
  const res = await chat([user("u1")]);
  expect(res.headers.get(AGENT_HEADER)).toBeNull();
  await readReply(res);
  expect(lastRequest.system).toContain("Current mode: Build.");
  expect(lastRequest.tools).not.toContain("task");
});

test("a conversation with a subagent the server doesn't know goes on", async () => {
  replies = [says(100, 10)];
  await readReply(
    await chat([
      user("u1"),
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-task",
            toolCallId: "t1",
            state: "output-available",
            input: { agent: "stranger", description: "Look", prompt: "Go" },
            output: {
              agent: "stranger",
              outcome: "completed",
              text: "Two bugs.",
              cut: false,
              sessionId: "child",
            },
          },
        ],
      },
      user("u2"),
    ]),
  );
  expect(lastRequest.messages).toContain("Two bugs.");
});

// Deleting a session -------------------------------------------------------

/** `reply`, its body held back until `gate` opens. */
function heldBack(reply: Reply, gate: Promise<void>): Reply {
  return async (init) => {
    const res = await reply(init);
    const body = res.body;
    if (body === null) {
      return res;
    }
    return new Response(
      new ReadableStream({
        async start(controller) {
          await gate;
          const reader = body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) {
              break;
            }
            controller.enqueue(value);
          }
          controller.close();
        },
      }),
      { status: res.status, headers: res.headers },
    );
  };
}

function deleteSession(id = sessionId) {
  return app.request(`/sessions/${id}`, { method: "DELETE" });
}

const ONE_DOLLAR = {
  inputTokens: 100_000,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  costUsd: 1,
};

test("deleting a session leaves what it used and isn't charged yet to be spent", async () => {
  const { creditBalance, recordReplyUsage, recordSideUsage } = await import(
    "../lib/billing"
  );
  await recordReplyUsage(
    { id: "u1", sessionId, mode: "build" },
    "claude-sonnet-5-5",
    [{ usage: ONE_DOLLAR, estimated: false }],
  );
  await prisma.$transaction((db) =>
    recordSideUsage(db, sessionId, "title", {
      modelId: "gpt-6-luna",
      usage: ONE_DOLLAR,
    }),
  );
  const before = (await creditBalance(USER)).spendableCredits;
  expect(before).toBeLessThan(1_000);

  expect((await deleteSession()).status).toBe(200);

  expect((await creditBalance(USER)).spendableCredits).toBe(before);
});

test("a turn left open in a deleted session is charged, exactly once", async () => {
  // The reply asked for a tool, and the CLI quit before sending its result.
  replies = [readsFile(1, 10_000, 1_000)];
  await readReply(await chat([user("u1")]));
  expect(polar.events).toEqual([]);

  expect((await deleteSession()).status).toBe(200);
  // A turn in another session charges what earlier turns left.
  const other = await prisma.session.create({ data: { userId: USER } });
  replies = [says(1_000, 10)];
  await readReply(
    await post(`/chat/${other.id}`, {
      messages: [user("u2")],
      mode: "build",
      modelId: "claude-sonnet-5-5",
    }),
  );

  // $0.03 of Sonnet, sold for 3 credits.
  expect(
    polar.events.filter(({ metadata }) => metadata?.turnId === "u1"),
  ).toEqual([expect.objectContaining({ credits: 3, eventId: "u1:0" })]);
});

test("a deleted session's turn that Polar missed is charged with the next turn anywhere, at once", async () => {
  replies = [readsFile(1, 10_000, 1_000)];
  await readReply(await chat([user("u1")]));
  polar.setDown(true);
  expect((await deleteSession()).status).toBe(200);
  polar.setDown(false);
  expect(polar.events).toEqual([]);

  // Not an hour later: the deleted session can't go on.
  const other = await prisma.session.create({ data: { userId: USER } });
  replies = [says(1_000, 10)];
  await readReply(
    await post(`/chat/${other.id}`, {
      messages: [user("u2")],
      mode: "build",
      modelId: "claude-sonnet-5-5",
    }),
  );

  expect(polar.events.map(({ eventId }) => eventId)).toContain("u1:0");
});

test("a reply that ends after its session is deleted records its usage, but not itself", async () => {
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  replies = [heldBack(says(10_000, 1_000), gate)];
  const pending = chat([user("u1")]);
  while (modelCalls === 0) {
    await Bun.sleep(5);
  }

  expect((await deleteSession()).status).toBe(200);
  open();
  await readReply(await pending);

  expect(await prisma.message.count({ where: { sessionId } })).toBe(0);
  expect(
    await prisma.usageRecord.count({ where: { sessionId, turnId: "u1" } }),
  ).toBe(1);
  expect(polar.events.map(({ eventId }) => eventId)).toEqual(["u1:0"]);
});

test("a deleted session is gone for its user: not listed, and every route says so", async () => {
  replies = [says(1_000, 10)];
  await readReply(await chat([user("u1")]));
  expect((await deleteSession()).status).toBe(200);

  const listed = z
    .object({ sessions: z.array(z.object({ id: z.string() })) })
    .parse(await (await app.request("/sessions")).json());
  expect(listed.sessions.map(({ id }) => id)).not.toContain(sessionId);

  const body = {
    messages: [user("u2")],
    mode: "build",
    modelId: "claude-sonnet-5-5",
  };
  // One at a time: the test database serves one connection.
  const requests = [
    () => app.request(`/sessions/${sessionId}/messages`),
    () => app.request(`/sessions/${sessionId}/budget`),
    () =>
      post(
        `/sessions/${sessionId}/budget`,
        { budgetCredits: 5 },
        { method: "PUT" },
      ),
    () =>
      post(`/sessions/${sessionId}`, { title: "Back" }, { method: "PATCH" }),
    () => post(`/sessions/${sessionId}/fork`, {}),
    () => post(`/sessions/${sessionId}/title`, {}),
    () => post(`/chat/${sessionId}`, body),
    () => post(`/chat/${sessionId}/placeholder`, body),
    () => post(`/chat/${sessionId}/compact`, body),
    () => deleteSession(),
  ];
  const statuses: number[] = [];
  for (const send of requests) {
    statuses.push((await send()).status);
  }
  expect(statuses).toEqual(requests.map(() => 404));
  expect(modelCalls).toBe(1);
});

test("a fork of a deleted session goes on as before", async () => {
  replies = [says(1_000, 10)];
  await readReply(await chat([user("u1", "Fix the bug")]));
  const { id: forkId } = z
    .object({ id: z.string() })
    .parse(await (await post(`/sessions/${sessionId}/fork`, {})).json());

  expect((await deleteSession()).status).toBe(200);

  const { messages } = z
    .object({ messages: z.array(z.object({ payload: z.unknown() })) })
    .parse(await (await app.request(`/sessions/${forkId}/messages`)).json());
  expect(messages).toHaveLength(2);
  const listed = z
    .object({ sessions: z.array(z.object({ id: z.string() })) })
    .parse(await (await app.request("/sessions")).json());
  expect(listed.sessions.map(({ id }) => id)).toContain(forkId);
  replies = [says(1_000, 10)];
  await readReply(
    await post(`/chat/${forkId}`, {
      messages: [...messages.map(({ payload }) => payload), user("u2")],
      mode: "build",
      modelId: "claude-sonnet-5-5",
    }),
  );
});

const storedMessagesSchema = z.object({
  messages: z.array(z.object({ payload: z.unknown() })),
});

test("a session closed during a tool call opens again, and goes on", async () => {
  replies = [
    () =>
      streamedReply(
        {
          tool: "write_file",
          toolCallId: "call_1",
          input: { path: "a.ts", content: "x" },
        },
        { input: 1_000, output: 10 },
      ),
    says(1_000, 10),
  ];
  await readReply(await chat([user("u1")]));

  // The CLI was closed before it sent the result, and opens the session.
  const opened = storedMessagesSchema.parse(
    await (await app.request(`/sessions/${sessionId}/messages`)).json(),
  );
  const messages = opened.messages.map(({ payload }) => payload);
  expect(partsOf(messages[1]).parts.at(-1)).toMatchObject({
    type: "tool-write_file",
    state: "output-error",
    errorText: expect.stringContaining("No result was recorded."),
  });
  await validateCodingAgentMessages(messages);

  await readReply(
    await post(`/chat/${sessionId}`, {
      messages: [...messages, user("u2", "Go on")],
      mode: "build",
      modelId: "claude-sonnet-5-5",
    }),
  );
  expect(lastRequest.messages).toContain("No result was recorded.");
});

/**
 * A provider whose connection drops in the middle of a reply, over a real
 * socket: what `fetch` throws then is nothing a made-up stream shows.
 */
async function breakingProvider(text: string) {
  const whole = await streamedReply({ text }, { input: 10, output: 1 }).text();
  const [begun = ""] = whole.split("event: content_block_stop");
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      async data(socket) {
        socket.write(
          `HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n${Buffer.byteLength(begun).toString(16)}\r\n${begun}\r\n`,
        );
        await Bun.sleep(50);
        socket.terminate();
      },
    },
  });
  return {
    reply: () => realFetch(`http://127.0.0.1:${server.port}`),
    [Symbol.dispose]: () => server.stop(true),
  };
}

const errorChunkSchema = z.object({
  type: z.literal("error"),
  errorText: z.string(),
});

test("a provider that breaks off is told as that, not as a broken server", async () => {
  using provider = await breakingProvider("A part of the answer");
  replies = [provider.reply];

  const res = await chat([user("u1")]);
  expect(res.status).toBe(200);
  // It ends as every reply does: only a broken server breaks off itself.
  const lines = (await res.text()).split("\n");

  const errors = lines
    .filter((line) => line.startsWith("data: {"))
    .map((line) => errorChunkSchema.safeParse(JSON.parse(line.slice(6))).data)
    .filter((chunk) => chunk !== undefined);
  expect(errors.map((chunk) => parseChatError(chunk.errorText)?.kind)).toEqual([
    "overloaded",
  ]);
  expect(lines.join("")).toContain("A part of the answer");
});

test("a NUL and half an emoji in a tool's result: the turn is saved and goes on", async () => {
  const half = "😀".slice(0, 1);
  const step = {
    type: "tool-bash",
    toolCallId: "call_1",
    state: "output-available",
    input: { command: "find . -print0" },
    output: {
      stdout: `./a.ts\0./b.ts\0${half}`,
      stderr: "",
      exitCode: 0,
      truncated: false,
      timedOut: false,
    },
  };
  replies = [says(1_000, 10)];

  const res = await chat([
    user("u1", `Look: ${half}`),
    { id: "a1", role: "assistant", parts: [{ type: "step-start" }, step] },
  ]);
  expect(await res.text()).not.toContain('"type":"error"');

  expect(JSON.stringify(await storedReply("a1"))).toContain(
    "./a.ts\uFFFD./b.ts\uFFFD\uFFFD",
  );
  expect(await prisma.usageRecord.count()).toBe(1);
  // Providers refuse a request with half a character in it.
  expect(lastRequest.messages).not.toMatch(/\\u0000|\\ud[89a-f]/i);
  expect(lastRequest.messages).toContain("./a.ts\uFFFD./b.ts");
});
