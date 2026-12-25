import { beforeEach, expect, test } from "bun:test";
import { startTestDatabase } from "@newcode/db/testing";
import type { IngestUsageInput } from "@newcode/payments";
import { getCodingModel } from "newcode-ai";
import { createFakePolar } from "../testing/fake-polar";

// The real queries; only Polar is stood in for.
await startTestDatabase();
const { prisma } = await import("@newcode/db");
const { setPaymentsService } = await import("./payments");
const { admitTurn, chargeTurn, recordReplyUsage } = await import("./billing");

const USER = "user_1";
const TURN = "u1";
let polar = createFakePolar(1_000);
let sessionId = "";

beforeEach(async () => {
  polar = createFakePolar(1_000);
  setPaymentsService(polar.service);
  await prisma.session.deleteMany();
  ({ id: sessionId } = await prisma.session.create({ data: { userId: USER } }));
});

/** A model call that cost $0.10, sold for 10 credits. */
function useTenCredits() {
  return recordReplyUsage(
    { id: TURN, sessionId, mode: "build" },
    "claude-sonnet-5-5",
    [
      {
        usage: {
          inputTokens: 50_000,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          costUsd: 0.1,
        },
        estimated: false,
      },
    ],
  );
}

/** What Polar counted, next to what we think it counted. */
async function creditsOnBothSides() {
  const { credits, chargedCredits } = await prisma.turn.findUniqueOrThrow({
    where: { id: TURN },
  });
  return {
    polar: polar.events.reduce((sum, event) => sum + event.credits, 0),
    turn: credits,
    charged: chargedCredits,
    unreported: await prisma.usageRecord.count({ where: { reportedAt: null } }),
  };
}

const ALL_CHARGED = { polar: 20, turn: 20, charged: 20, unreported: 0 };

/** Polar gets the first event, and its answer waits for `answer()`. */
function holdFirstAnswer() {
  const received = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  let isFirst = true;
  setPaymentsService({
    ...polar.service,
    async ingestUsage(event: IngestUsageInput) {
      await polar.service.ingestUsage(event);
      if (isFirst) {
        isFirst = false;
        received.resolve();
        await answered.promise;
      }
    },
  });
  return { received: received.promise, answer: answered.resolve };
}

test("two charges at once, with usage arriving between them, charge all of it once", async () => {
  await useTenCredits();
  const { received, answer } = holdFirstAnswer();
  const first = chargeTurn(TURN);
  await received;

  await useTenCredits();
  // To its end: the in-memory database can't take queries in parallel.
  await chargeTurn(TURN);
  answer();
  await first;

  expect(await creditsOnBothSides()).toEqual(ALL_CHARGED);
});

test("an event Polar got, but whose answer was lost, is sent again as it was", async () => {
  await useTenCredits();
  const sent: IngestUsageInput[] = [];
  setPaymentsService({
    ...polar.service,
    async ingestUsage(event) {
      sent.push(event);
      await polar.service.ingestUsage(event);
      if (sent.length === 1) {
        throw new Error("the connection was lost");
      }
    },
  });
  await chargeTurn(TURN);

  await useTenCredits();
  await chargeTurn(TURN);

  expect(sent[1]).toEqual(sent[0]);
  expect(await creditsOnBothSides()).toEqual(ALL_CHARGED);
});

test("while Polar is down the event waits; the next turn sends it, then the usage that came since", async () => {
  await useTenCredits();
  polar.setDown(true);
  await chargeTurn(TURN);
  const { pendingCharge } = await prisma.turn.findUniqueOrThrow({
    where: { id: TURN },
  });
  expect(pendingCharge).toMatchObject({ event: { eventId: "u1:0" } });

  await useTenCredits();
  await chargeTurn(TURN);
  polar.setDown(false);
  await admitTurn({ id: sessionId, userId: USER, budgetCredits: null }, "u2", {
    model: getCodingModel("claude-sonnet-5-5"),
    contextTokens: 1_000,
  });

  expect(
    polar.events.map(({ eventId, credits }) => [eventId, credits]),
  ).toEqual([
    ["u1:0", 10],
    ["u1:10", 10],
  ]);
  expect(await creditsOnBothSides()).toEqual(ALL_CHARGED);
});

/** Runs a charge that stops for good at Polar, as when the server crashes. */
async function chargeAndCrash({ isCounted }: { isCounted: boolean }) {
  const reached = Promise.withResolvers<IngestUsageInput>();
  setPaymentsService({
    ...polar.service,
    async ingestUsage(event) {
      if (isCounted) {
        await polar.service.ingestUsage(event);
      }
      reached.resolve(event);
      await new Promise<never>(() => {});
    },
  });
  void chargeTurn(TURN);
  const event = await reached.promise;
  const sent: IngestUsageInput[] = [];
  setPaymentsService({
    ...polar.service,
    async ingestUsage(next) {
      sent.push(next);
      await polar.service.ingestUsage(next);
    },
  });
  /** `sent` is what was sent after the crash. */
  return { event, sent };
}

test.each([
  ["once the event is saved, before it is sent", false],
  ["once Polar has the event, before that is noted", true],
])("a crash %s loses nothing", async (_, isCounted) => {
  await useTenCredits();
  const { event, sent } = await chargeAndCrash({ isCounted });
  await useTenCredits();

  await chargeTurn(TURN);

  expect(sent[0]).toEqual(event);
  expect(await creditsOnBothSides()).toEqual(ALL_CHARGED);
});

test("after a charge is noted, only what came since is charged", async () => {
  await useTenCredits();
  await chargeTurn(TURN);
  // As after a crash right then: nothing is left in memory.
  await chargeTurn(TURN);
  await useTenCredits();
  await chargeTurn(TURN);

  expect(polar.events.map(({ eventId }) => eventId)).toEqual(["u1:0", "u1:10"]);
  expect(await creditsOnBothSides()).toEqual(ALL_CHARGED);
});

test("a saved event that can't be read is logged, and stops no new turn", async () => {
  await useTenCredits();
  await prisma.turn.update({
    where: { id: TURN },
    data: { pendingCharge: { event: "broken" } },
  });

  const admission = await admitTurn(
    { id: sessionId, userId: USER, budgetCredits: null },
    "u2",
    { model: getCodingModel("claude-sonnet-5-5"), contextTokens: 1_000 },
  );

  expect(admission.ok).toBe(true);
  expect(polar.events).toEqual([]);
  expect(await prisma.sessionEvent.count({ where: { sessionId } })).toBe(1);
});

test("a failed try leaves the turn as long abandoned as it was", async () => {
  await useTenCredits();
  const quietSince = new Date("2026-01-01T00:00:00Z");
  await prisma.turn.update({
    where: { id: TURN },
    data: { updatedAt: quietSince },
  });
  polar.setDown(true);
  await chargeTurn(TURN);

  const { updatedAt } = await prisma.turn.findUniqueOrThrow({
    where: { id: TURN },
  });
  expect(updatedAt).toEqual(quietSince);
});
