import { beforeEach, describe, expect, test } from "bun:test";
import { startTestDatabase } from "@newcode/db/testing";
import { Hono } from "hono";
import { z } from "zod";
import type { AuthVariables } from "../middleware/auth";
import { createFakePolar } from "../testing/fake-polar";

// The real routes and database; only Polar and sign-in are stood in for.
await startTestDatabase();
const { prisma } = await import("@newcode/db");
const { setPaymentsService } = await import("../lib/payments");
const { chatRoutes } = await import("./chat");
const { sessionRoutes } = await import("./sessions");

const USER = "user_1";
const app = new Hono<AuthVariables>()
  .use("*", async (c, next) => {
    c.set("userId", c.req.header("x-user") ?? USER);
    await next();
  })
  .route("/chat", chatRoutes)
  .route("/sessions", sessionRoutes);

beforeEach(async () => {
  setPaymentsService(createFakePolar(1_000).service);
  await prisma.session.deleteMany();
  await prisma.session.create({
    data: { id: "parent", userId: USER, title: "Auth work" },
  });
  await addPrompt("u1", 0);
});

function addPrompt(id: string, seconds: number, sessionId = "parent") {
  return prisma.message.create({
    data: {
      id,
      sessionId,
      role: "user",
      mode: "build",
      createdAt: new Date(Date.parse("2026-12-24T10:00:00Z") + seconds * 1000),
      payload: { id, role: "user", parts: [{ type: "text", text: "Go" }] },
    },
  });
}

function request(
  path: string,
  method: string,
  { body, user = USER }: { body?: object; user?: string } = {},
) {
  return app.request(path, {
    method,
    headers: { "content-type": "application/json", "x-user": user },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function start(
  body: object = {},
  { parent = "parent", user = USER }: { parent?: string; user?: string } = {},
) {
  return request(`/sessions/${parent}/subagents`, "POST", {
    body: {
      agent: "explore",
      turnId: "u1",
      mode: "build",
      modelId: "claude-opus-5-5",
      ...body,
    },
    user,
  });
}

const createdSchema = z.object({ id: z.string() });
async function startedId(body: object = {}) {
  const res = await start(body);
  expect(res.status).toBe(201);
  return createdSchema.parse(await res.json()).id;
}

const refusalSchema = z.object({ message: z.string() });
async function refusalOf(res: Response) {
  return {
    status: res.status,
    message: refusalSchema.parse(await res.json()).message,
  };
}

const children = () =>
  prisma.session.count({ where: { agent: { not: null } } });

describe("starting a subagent", () => {
  test("makes a child session with its agent, model and turn", async () => {
    const explore = await startedId();
    const general = await startedId({ agent: "general" });

    expect(
      await prisma.session.findUniqueOrThrow({ where: { id: explore } }),
    ).toMatchObject({
      userId: USER,
      parentId: "parent",
      agent: "explore",
      agentModel: "claude-haiku-5-5",
      parentTurnId: "u1",
    });
    expect(
      await prisma.session.findUniqueOrThrow({ where: { id: general } }),
    ).toMatchObject({ agent: "general", agentModel: "claude-opus-5-5" });
  });

  test("makes the parent's turn if it has none yet, and never changes one", async () => {
    await startedId();
    expect(
      await prisma.turn.findUniqueOrThrow({ where: { id: "u1" } }),
    ).toMatchObject({
      sessionId: "parent",
      model: "claude-opus-5-5",
      mode: "build",
      credits: 0,
    });

    await startedId({ modelId: "gpt-6-luna", mode: "plan" });

    expect(
      await prisma.turn.findUniqueOrThrow({ where: { id: "u1" } }),
    ).toMatchObject({ model: "claude-opus-5-5", mode: "build" });
  });

  test("needs a live session of the user's own", async () => {
    expect((await start({}, { user: "user_2" })).status).toBe(404);
    expect((await start({}, { parent: "nowhere" })).status).toBe(404);

    await request("/sessions/parent", "DELETE");
    expect((await start()).status).toBe(404);
    expect(await children()).toBe(0);
  });

  test("a subagent can't start another", async () => {
    const child = await startedId();
    await addPrompt("u2", 1, child);

    expect((await start({ turnId: "u2" }, { parent: child })).status).toBe(404);
    expect(await children()).toBe(1);
  });

  test("needs the parent's latest prompt as its turn", async () => {
    await prisma.session.create({ data: { id: "other", userId: USER } });
    await addPrompt("elsewhere", 5, "other");
    await prisma.message.create({
      data: {
        id: "reply",
        sessionId: "parent",
        role: "assistant",
        mode: "build",
        payload: {},
      },
    });
    await addPrompt("u2", 1);

    for (const turnId of ["u1", "elsewhere", "reply", "unknown"]) {
      expect((await start({ turnId })).status).toBe(409);
    }
    expect((await start({ turnId: "u2" })).status).toBe(201);
  });

  test("general can't be started from plan mode, explore can", async () => {
    expect(
      await refusalOf(await start({ agent: "general", mode: "plan" })),
    ).toEqual({
      status: 409,
      message: "general isn't available in plan mode. Use explore.",
    });
    expect((await start({ mode: "plan" })).status).toBe(201);
    expect((await start({ agent: "root" })).status).toBe(400);
  });

  test("ten a turn, also when more are started at once", async () => {
    const statuses = await Promise.all(
      Array.from({ length: 14 }, async () => (await start()).status),
    );

    expect(statuses.filter((status) => status === 201)).toHaveLength(10);
    expect(statuses.filter((status) => status === 409)).toHaveLength(4);
    expect(await children()).toBe(10);
    expect((await refusalOf(await start())).message).toContain(
      "already started 10 subagents",
    );

    await addPrompt("u2", 1);
    expect((await start({ turnId: "u2" })).status).toBe(201);
  });
});

describe("a child session", () => {
  test("isn't listed, and is opened to read, with who it is", async () => {
    const child = await startedId();
    await addPrompt("brief", 1, child);

    expect(await (await request("/sessions", "GET")).json()).toMatchObject({
      sessions: [{ id: "parent" }],
    });
    expect(
      await (await request(`/sessions/${child}/messages`, "GET")).json(),
    ).toMatchObject({
      messages: [{ payload: { id: "brief" } }],
      subagent: { agent: "explore", parentId: "parent" },
    });
    expect(
      await (await request("/sessions/parent/messages", "GET")).json(),
    ).toMatchObject({ subagent: null });
  });

  test("one whose subagent the server doesn't know opens to read, and does no more", async () => {
    await prisma.session.create({
      data: {
        id: "strange",
        userId: USER,
        parentId: "parent",
        parentTurnId: "u1",
        agent: "stranger",
        agentModel: "claude-haiku-5-5",
      },
    });
    const opened = await request("/sessions/strange/messages", "GET");
    expect(opened.status).toBe(200);
    expect(await opened.json()).toMatchObject({
      subagent: { agent: "stranger", parentId: "parent" },
    });
    const refused = await request("/chat/strange", "POST", {
      body: {
        messages: [
          { id: "m1", role: "user", parts: [{ type: "text", text: "Go" }] },
        ],
        mode: "build",
        modelId: "claude-haiku-5-5",
      },
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      message: expect.stringContaining("unknown subagent"),
    });
  });

  test("can't be renamed, forked, named, budgeted or deleted by itself", async () => {
    const child = await startedId();
    await addPrompt("brief", 1, child);

    const refused = await Promise.all([
      request(`/sessions/${child}`, "PATCH", { body: { title: "Mine" } }),
      request(`/sessions/${child}`, "DELETE"),
      request(`/sessions/${child}/fork`, "POST", { body: {} }),
      request(`/sessions/${child}/title`, "POST"),
      request(`/sessions/${child}/budget`, "GET"),
      request(`/sessions/${child}/budget`, "PUT", {
        body: { budgetCredits: 5 },
      }),
    ]);

    expect(refused.map(({ status }) => status)).toEqual(Array(6).fill(404));
    expect(await prisma.session.count()).toBe(2);
  });

  test("is deleted with its parent, a fork isn't", async () => {
    const child = await startedId();
    await addPrompt("brief", 1, child);
    const fork = createdSchema.parse(
      await (
        await request("/sessions/parent/fork", "POST", { body: {} })
      ).json(),
    ).id;
    // The fork has the messages, not the child.
    expect(await prisma.session.count({ where: { parentId: fork } })).toBe(0);

    await request("/sessions/parent", "DELETE");

    expect(
      await prisma.session.findUniqueOrThrow({ where: { id: child } }),
    ).toMatchObject({ deletedAt: expect.any(Date) });
    expect(await prisma.message.count({ where: { sessionId: child } })).toBe(0);
    expect((await request(`/sessions/${child}/messages`, "GET")).status).toBe(
      404,
    );
    expect((await request(`/sessions/${fork}/messages`, "GET")).status).toBe(
      200,
    );
  });

  test("never outlives a parent deleted at the same moment", async () => {
    for (let round = 0; round < 15; round++) {
      const parent = `parent_${round}`;
      await prisma.session.create({ data: { id: parent, userId: USER } });
      await addPrompt(`p_${round}`, 0, parent);

      const starts = Array.from({ length: 4 }, () =>
        start({ turnId: `p_${round}` }, { parent }),
      );
      const deleted = request(`/sessions/${parent}`, "DELETE");
      const statuses = (await Promise.all(starts)).map(({ status }) => status);

      expect((await deleted).status).toBe(200);
      expect(statuses.every((status) => [201, 404, 409].includes(status))).toBe(
        true,
      );
      expect(
        await prisma.session.count({
          where: { parentId: parent, deletedAt: null },
        }),
      ).toBe(0);
    }
  });
});
