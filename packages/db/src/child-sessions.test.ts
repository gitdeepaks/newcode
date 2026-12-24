import { beforeEach, expect, test } from "bun:test";
import { startTestDatabase } from "./testing";

await startTestDatabase();
const { prisma } = await import("./index");

const CHILD = {
  userId: "user_1",
  parentId: "parent",
  parentTurnId: "u1",
  agent: "explore",
  agentModel: "gpt-6-luna",
};

beforeEach(async () => {
  await prisma.session.deleteMany();
  await prisma.session.create({ data: { id: "parent", userId: "user_1" } });
});

test("a fork has a parent and no agent, a child session has both", async () => {
  await prisma.session.create({
    data: { userId: "user_1", parentId: "parent" },
  });
  await prisma.session.create({ data: CHILD });

  expect(await prisma.session.count({ where: { parentId: "parent" } })).toBe(2);
});

test.each([
  ["no parent", { parentId: null }],
  ["no turn", { parentTurnId: null }],
  ["no model", { agentModel: null }],
  ["no agent", { agent: null }],
])("the database refuses a child session with %s", async (_, missing) => {
  await expect(
    prisma.session.create({ data: { ...CHILD, ...missing } }),
  ).rejects.toThrow("Session_child_check");
});
