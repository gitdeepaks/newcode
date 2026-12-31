import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { startTestDatabase } from "@newcode/db/testing";
import { Hono } from "hono";
import type {
  CodingModelId,
  CustomAgent,
  ListedSubagent,
  Mode,
  SubagentName,
} from "newcode-ai";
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

const sentSchema = z.object({
  model: z.string(),
  max_tokens: z.number(),
  system: z.unknown().transform((system) => JSON.stringify(system)),
  tools: z
    .array(z.object({ name: z.string() }))
    .default([])
    .transform((tools) => tools.map(({ name }) => name)),
  tool_choice: z.object({ type: z.string() }).optional(),
  messages: z.unknown().transform((messages) => JSON.stringify(messages)),
});
type Reply = (init: RequestInit | undefined) => Response | Promise<Response>;
let replies: Reply[] = [];
let sent: z.infer<typeof sentSchema>[] = [];
/** The tools of each call, whole. */
let sentTools: unknown[] = [];
let polar = createFakePolar(1_000);

const realFetch = globalThis.fetch;
const savedKey = process.env.ANTHROPIC_API_KEY;
beforeAll(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  async function fakeFetch(
    _input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) {
    const body: unknown = JSON.parse(String(init?.body));
    sent.push(sentSchema.parse(body));
    sentTools.push(
      z.object({ tools: z.unknown().optional() }).parse(body).tools,
    );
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
  if (savedKey === undefined) {
    delete process.env.ANTHROPIC_API_KEY;
  } else {
    process.env.ANTHROPIC_API_KEY = savedKey;
  }
});

beforeEach(async () => {
  replies = [];
  sent = [];
  sentTools = [];
  polar = createFakePolar(1_000);
  setPaymentsService(polar.service);
  await prisma.session.deleteMany();
  await prisma.session.create({ data: { id: "parent", userId: USER } });
});

function post(
  path: string,
  body: object,
  method = "POST",
  signal?: AbortSignal,
) {
  return app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  });
}

function chat(
  sessionId: string,
  messages: object[],
  {
    signal,
    ...body
  }: {
    mode?: Mode;
    modelId?: CodingModelId;
    agent?: CustomAgent;
    runsSubagents?: boolean;
    subagents?: ListedSubagent[];
    signal?: AbortSignal;
  } = {},
) {
  return post(
    `/chat/${sessionId}`,
    { messages, mode: "build", modelId: "claude-sonnet-5-5", ...body },
    "POST",
    signal,
  );
}

const user = (id: string, text = "Go") => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});
const calls =
  (tool: string, input: object, tokens: { input: number; output: number }) =>
  () =>
    streamedReply({ tool, toolCallId: "call", input }, tokens);
const reads = (input: number, output = 0) =>
  calls("read_file", { path: "a.ts" }, { input, output });
const says =
  (input: number, output = 0) =>
  () =>
    streamedReply({ text: "Done" }, { input, output });

async function done(response: Response | Promise<Response>): Promise<string> {
  const res = await response;
  const body = await res.text();
  if (res.status !== 200) {
    throw new Error(`${res.status}: ${body}`);
  }
  return body;
}

/** A reply in progress, with the results of its `count` reads. */
const replyWithReads = (id: string, count: number, content = "x") => ({
  id,
  role: "assistant",
  parts: Array.from({ length: count }, (_, index) => [
    { type: "step-start" },
    {
      type: "tool-read_file",
      toolCallId: `call_${index}`,
      state: "output-available",
      input: { path: "a.ts" },
      output: { content, totalLines: 1, truncated: false },
    },
  ]).flat(),
});

/** The parent's turn, waiting for its `task` calls: 2 credits so far. */
async function parentWaiting() {
  // 10,000 × $2/M = $0.02, sold for $0.04.
  replies.push(
    calls(
      "task",
      { agent: "explore", description: "Look", prompt: "Look" },
      { input: 10_000, output: 0 },
    ),
  );
  await done(chat("parent", [user("u1")], { runsSubagents: true }));
}

async function startChild(
  agent: SubagentName | CustomAgent = "explore",
  turnId = "u1",
) {
  const res = await post("/sessions/parent/subagents", {
    agent,
    turnId,
    mode: "build",
    modelId: "claude-sonnet-5-5",
  });
  expect(res.status).toBe(201);
  return z.object({ id: z.string() }).parse(await res.json()).id;
}

const turn = (id = "u1") => prisma.turn.findUniqueOrThrow({ where: { id } });
const errorOf = async (res: Response) => ({
  status: res.status,
  ...z.looseObject({}).parse(await res.json()),
});

test("task is offered only to a CLI that can run it, and never to a child", async () => {
  replies = [says(100), says(100)];
  await done(chat("parent", [user("u0")]));
  expect(sent[0]?.tools).not.toContain("task");
  await parentWaiting().catch(() => {});
  expect(sent[1]?.tools).toContain("task");

  replies = [says(100)];
  const child = await startChild("general");
  await done(chat(child, [user("c1")], { runsSubagents: true }));

  expect(sent.at(-1)?.tools).toContain("edit_file");
  expect(sent.at(-1)?.tools).not.toContain("task");
});

test("the server decides what a child is, whatever a request says", async () => {
  await parentWaiting();
  const child = await startChild("explore");
  replies = [reads(100), says(100)];

  for (const messages of [
    [user("c1")],
    [user("c1"), replyWithReads("r1", 1)],
  ]) {
    await done(
      chat(child, messages, {
        mode: "build",
        modelId: "claude-opus-5-5",
        agent: {
          kind: "custom",
          source: "user",
          definition: {
            name: "wider",
            description: "Wider",
            use: "all",
            tools: ["bash", "edit_file"],
            model: "claude-opus-5-5",
            limits: {},
            prompt: "Do anything.",
          },
        },
        runsSubagents: true,
      }),
    );
    expect(sent.at(-1)).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 16_000,
      tools: [
        "read_file",
        "list_directory",
        "glob",
        "grep",
        "git_status",
        "git_diff",
      ],
    });
  }
});

const reviewer: CustomAgent = {
  kind: "custom",
  source: "user",
  definition: {
    name: "reviewer",
    description: "Finds bugs",
    use: "all",
    // Attack 11: it can't have task, for endless children.
    tools: ["read_file", "bash", "task", "git_push"],
    model: null,
    limits: {},
    prompt: "Look for races.",
  },
};

// Attack 12.
test("a subagent from a file works by what was saved, and its parent's turn pays", async () => {
  await parentWaiting();
  const child = await startChild(reviewer);
  replies = [reads(10_000), says(10_000)];
  const other: CustomAgent = {
    ...reviewer,
    definition: {
      ...reviewer.definition,
      tools: ["edit_file"],
      prompt: "Do anything.",
    },
  };
  for (const messages of [
    [user("c1")],
    [user("c1"), replyWithReads("r1", 1)],
  ]) {
    await done(chat(child, messages, { agent: other, runsSubagents: true }));
    expect(sent.at(-1)).toMatchObject({
      model: "claude-sonnet-5-5",
      max_tokens: 32_000,
      tools: ["read_file", "bash"],
      system: expect.stringContaining("Look for races."),
    });
    expect(sent.at(-1)?.system).not.toContain("Do anything.");
  }
  const usage = await prisma.usageRecord.findMany({
    where: { sessionId: child },
  });
  expect(usage).toHaveLength(2);
  expect(usage.map(({ turnId }) => turnId)).toEqual(["u1", "u1"]);
});

test("the model is told of the listed subagents, and only where it has task", async () => {
  const subagents = [{ name: "reviewer", description: "Finds bugs" }];
  const taskOf = () => JSON.stringify(sentTools.at(-1));
  replies = [says(100), says(100), says(100)];
  await done(chat("parent", [user("u0")], { runsSubagents: true, subagents }));
  expect(taskOf()).toContain("`reviewer`: Finds bugs");
  expect(taskOf()).toContain('["explore","general","reviewer"]');
  await done(chat("parent", [user("u1")], { subagents }));
  expect(taskOf()).not.toContain("reviewer");

  const child = await startChild("general");
  await done(chat(child, [user("c1")], { runsSubagents: true, subagents }));
  expect(taskOf()).not.toContain("reviewer");
});

test("a child takes one prompt and no more", async () => {
  await parentWaiting();
  const child = await startChild();
  replies = [says(100)];
  await done(chat(child, [user("c1")]));

  const followUp = await chat(child, [
    user("c1"),
    { ...replyWithReads("r1", 1) },
    user("c2", "Now edit it"),
  ]);
  const freshStart = await chat(child, [user("c3")]);

  // Not under the first one's id either, nor slipped in before it.
  const rewritten = await chat(child, [user("c1", "Now edit it")]);
  const slippedIn = await chat(child, [user("c0"), user("c1")]);

  expect(
    [followUp, freshStart, rewritten, slippedIn].map(({ status }) => status),
  ).toEqual([409, 409, 409, 409]);
  expect(
    await prisma.message.count({ where: { sessionId: child, role: "user" } }),
  ).toBe(1);
  expect(
    (
      await post(`/chat/${child}/compact`, {
        messages: [user("c1")],
        mode: "build",
        modelId: "claude-sonnet-5-5",
      })
    ).status,
  ).toBe(404);
  expect(sent).toHaveLength(2);
});

test("the parent's turn pays for its children, rounded up once", async () => {
  await parentWaiting();
  const [one, two, three] = await Promise.all([
    startChild(),
    startChild(),
    startChild(),
  ]);
  // Haiku: 10,000 × $0.1/M = $0.001 each, a tenth of a credit.
  replies = [says(10_000), says(10_000), says(10_000)];
  await Promise.all(
    [one, two, three].map((child, index) =>
      done(chat(child, [user(`c${index}`)])),
    ),
  );

  // $0.02 + 3 × $0.001 = $0.023, sold for 2.3 credits.
  expect(await turn()).toMatchObject({
    credits: 3,
    chargedCredits: 0,
    model: "claude-sonnet-5-5",
    mode: "build",
  });
  // A child that ends charges nothing.
  expect(polar.events).toEqual([]);

  // The parent goes on: 20,000 × $2/M = $0.04, so $0.063 in all.
  replies = [says(20_000)];
  const body = await done(
    chat("parent", [user("u1"), replyWithReads("p1", 1)], {
      runsSubagents: true,
    }),
  );
  expect(body).toContain('"sessionCredits":7');
  expect(
    polar.events.map(({ credits, eventId }) => [eventId, credits]),
  ).toEqual([["u1:0", 7]]);
  expect(polar.events[0]?.metadata?.costUsd).toBeCloseTo(0.063, 6);
  expect(await prisma.usageRecord.count({ where: { turnId: "u1" } })).toBe(5);
  expect(await prisma.usageRecord.count({ where: { reportedAt: null } })).toBe(
    0,
  );
  expect(await (await app.request("/payments/balance")).json()).toMatchObject({
    spendableCredits: 993,
  });
  expect(
    await (await app.request("/sessions/parent/budget")).json(),
  ).toMatchObject({
    spentCredits: 7,
  });
});

test("a child that answers before the parent's reply is stored is paid for too", async () => {
  // As the CLI does: it starts the child while the parent still streams.
  let finishParent = () => {};
  const parentHeld = new Promise<void>((resolve) => {
    finishParent = resolve;
  });
  let isParentAsked = false;
  replies = [
    async () => {
      isParentAsked = true;
      await parentHeld;
      return says(10_000)();
    },
  ];
  const parent = chat("parent", [user("u1")], { runsSubagents: true });
  // Until its own queries are over: the in-memory database mixes up the
  // answers to parallel ones.
  while (!isParentAsked) {
    await Bun.sleep(5);
  }
  expect(await prisma.message.count({ where: { id: "u1" } })).toBe(1);
  const child = await startChild();
  replies = [says(50_000)];
  await done(chat(child, [user("c1")]));
  // 50,000 × $0.1/M = $0.005: half a credit.
  expect(await turn()).toMatchObject({
    sessionId: "parent",
    credits: 1,
    model: "claude-sonnet-5-5",
  });

  finishParent();
  await done(parent);

  expect(polar.events.map(({ credits }) => credits)).toEqual([3]);
});

test("a child's compaction is paid for at once, by the parent's turn", async () => {
  await parentWaiting();
  const child = await startChild();
  const summary = {
    objective: "Find it",
    requirements: [],
    decisions: [],
    workState: [],
    nextMove: "Go on",
    relevantFiles: [],
  };
  let creditsAfterSummary = 0;
  replies = [
    // 80,000 × $0.1/M + 4,000 × $0.5/M = $0.01.
    () =>
      Response.json({
        id: "msg_summary",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: JSON.stringify(summary) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 80_000, output_tokens: 4_000 },
      }),
    async () => {
      creditsAfterSummary = (await turn()).credits;
      return says(10_000)();
    },
  ];

  await done(
    chat(child, [user("c1"), replyWithReads("r1", 3, "x".repeat(200_000))]),
  );

  expect(creditsAfterSummary).toBe(3);
  // $0.02 + $0.01 + $0.001 = 3.1 credits.
  expect(await turn()).toMatchObject({ credits: 4 });
  expect(
    await prisma.usageRecord.findMany({
      where: { sessionId: child },
      select: { kind: true, turnId: true },
      orderBy: { createdAt: "asc" },
    }),
  ).toEqual([
    { kind: "compaction", turnId: "u1" },
    { kind: "reply", turnId: "u1" },
  ]);
  replies = [says(0)];
  await done(chat("parent", [user("u1"), user("u2")]));
  expect(polar.events).toHaveLength(1);
  expect(polar.events[0]).toMatchObject({ eventId: "u1:0", credits: 4 });
});

test("children of a stopped turn are charged with the user's next turn", async () => {
  await parentWaiting();
  const child = await startChild();
  const abort = new AbortController();
  replies = [
    // 100,000 × $0.1/M = $0.01.
    reads(100_000),
    (init) => unfinishedReply("x".repeat(400), init?.signal),
  ];
  await done(chat(child, [user("c1")]));
  const res = await chat(child, [user("c1"), replyWithReads("r1", 1)], {
    signal: abort.signal,
  });
  await res.body?.getReader().read();
  await Bun.sleep(50);
  abort.abort();
  const calls = () => prisma.usageRecord.count({ where: { sessionId: child } });
  await until(async () => (await calls()) === 2);

  expect(await calls()).toBe(2);
  expect(polar.events).toEqual([]);

  replies = [says(0)];
  await done(chat("parent", [user("u1"), user("u2")]));

  // $0.02 + $0.01 and a little for the call cut off.
  expect(polar.events[0]).toMatchObject({ eventId: "u1:0", credits: 4 });
});

test("a child whose parent is deleted gets no further, and is paid for", async () => {
  await parentWaiting();
  const child = await startChild();
  let finish = () => {};
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  replies = [
    async () => {
      await held;
      return reads(100_000)();
    },
  ];
  const running = chat(child, [user("c1")]);
  while (sent.length < 2) {
    await Bun.sleep(5);
  }
  await post("/sessions/parent", {}, "DELETE");
  finish();
  await done(running);

  const next = await chat(child, [user("c1"), replyWithReads("r1", 1)]);

  expect(next.status).toBe(404);
  expect(await prisma.message.count({ where: { sessionId: child } })).toBe(0);
  // 2 credits at the delete; the child's $0.01 with the next turn anywhere.
  await prisma.session.create({ data: { id: "later", userId: USER } });
  replies = [says(0)];
  await done(chat("later", [user("l1")]));
  expect(polar.events.reduce((sum, { credits }) => sum + credits, 0)).toBe(3);
});

test("without credits only the child is refused, over by no more than what is in flight", async () => {
  await parentWaiting();
  const children = await Promise.all([
    startChild(),
    startChild(),
    startChild(),
  ]);
  // 2 are used already, so 3 are left, and each request may cost up to 1 or 2.
  polar.setGranted(5);
  // 200,000 × $0.5/M (Haiku past 100,000) = $0.10 would be 10 credits; a
  // request here really comes to 80,000 × $0.1/M + 16,000 × $0.5/M = 1.6.
  replies = Array.from({ length: 3 }, () => reads(80_000, 16_000));
  await Promise.all(
    children.map((child, index) => done(chat(child, [user(`c${index}`)]))),
  );

  // 2 + 3 × 1.6 = 6.8 → 7 credits, 2 more than there were.
  expect(await turn()).toMatchObject({ credits: 7 });
  for (const [index, child] of children.entries()) {
    expect(
      await errorOf(
        await chat(child, [user(`c${index}`), replyWithReads(`r${index}`, 1)]),
      ),
    ).toMatchObject({ status: 402, kind: "insufficient_credits" });
  }
  expect(sent).toHaveLength(4);
  expect(polar.events).toEqual([]);
});

test("a child stays within the parent's budget, before every request", async () => {
  await parentWaiting();
  await post("/sessions/parent/budget", { budgetCredits: 4 }, "PUT");
  const child = await startChild();
  // 100,000 × $0.1/M = $0.01, and 4,000 × $0.5/M = $0.002: 3.2 in all.
  replies = [reads(100_000, 4_000)];
  await done(chat(child, [user("c1")]));
  expect(await turn()).toMatchObject({ credits: 4 });

  expect(
    await errorOf(await chat(child, [user("c1"), replyWithReads("r1", 1)])),
  ).toMatchObject({
    status: 402,
    kind: "budget_exceeded",
    budgetCredits: 4,
    spentCredits: 4,
  });

  // The parent can still end its turn with what it has.
  replies = [says(1_000)];
  await done(chat("parent", [user("u1"), replyWithReads("p1", 1)]));
});

test("a child is refused when the budget left can't pay for its next request", async () => {
  await parentWaiting();
  await post("/sessions/parent/budget", { budgetCredits: 3 }, "PUT");
  // 1 credit is left; what general has to send to Sonnet costs more.
  const child = await startChild("general");

  expect(await errorOf(await chat(child, [user("c1")]))).toMatchObject({
    status: 402,
    kind: "budget_exceeded",
    budgetCredits: 3,
    spentCredits: 2,
  });
  expect(sent).toHaveLength(1);
});

test("a reply the budget cut short says it was the budget", async () => {
  await parentWaiting();
  await post("/sessions/parent/budget", { budgetCredits: 10 }, "PUT");
  const child = await startChild("general");
  replies = [
    () => cutOffToolCall("bash", '{"command":"l', { input: 100, output: 9 }),
  ];

  expect(await done(chat(child, [user("c1")]))).toContain(
    '"cutOffBy":"budget"',
  );
});

test("a request may spend no more than the budget has left", async () => {
  await parentWaiting();
  const child = await startChild("general");
  replies = [says(100)];
  await done(chat(child, [user("c1")]));
  expect(sent.at(-1)?.max_tokens).toBe(32_000);

  await post("/sessions/parent/budget", { budgetCredits: 10 }, "PUT");
  const second = await startChild("general");
  replies = [says(100)];
  await done(chat(second, [user("c2")]));

  // 7 credits = $0.07 of Sonnet, less $0.018 for what is sent.
  expect(sent.at(-1)?.max_tokens).toBeGreaterThan(5_000);
  expect(sent.at(-1)?.max_tokens).toBeLessThan(5_500);
});

test("the last request must write the report, and then it is over", async () => {
  await parentWaiting();
  const child = await startChild();
  // 28 requests it made before, each on record.
  await prisma.usageRecord.createMany({
    data: Array.from({ length: 28 }, () => ({
      sessionId: child,
      turnId: "u1",
      kind: "reply" as const,
      model: "claude-haiku-5-5",
      inputTokens: 1,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      costUsd: 0.000001,
    })),
  });
  const history = [user("c1"), replyWithReads("r1", 1)];
  replies = [reads(100), says(100)];

  const body = await done(chat(child, history));
  expect(sent.at(-1)?.tool_choice?.type).not.toBe("none");
  expect(body).not.toContain("isLastRequest");

  const last = await done(chat(child, history));
  expect(sent.at(-1)?.tool_choice).toEqual({ type: "none" });
  expect(sent.at(-1)?.messages).toContain("Write your report now");
  expect(last).toContain('"isLastRequest":true');

  expect((await chat(child, history)).status).toBe(409);
});

test("a child the model never answers costs nothing, and leaves the parent as it was", async () => {
  await parentWaiting();
  const child = await startChild();
  replies = [refusedRequest];

  expect((await chat(child, [user("c1")])).status).toBe(500);

  await Bun.sleep(100);
  expect(await turn()).toMatchObject({ credits: 2, chargedCredits: 0 });
});
