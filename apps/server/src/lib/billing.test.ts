import { beforeEach, expect, test } from "bun:test";
import { startTestDatabase } from "@newcode/db/testing";
import type { IngestUsageInput } from "@newcode/payments";
import { createFakePolar } from "../testing/fake-polar";

// The real queries; only Polar is stood in for.
await startTestDatabase();
const { prisma } = await import("@newcode/db");
const { setPaymentsService } = await import("./payments");
const { chargeTurn, recordReplyUsage } = await import("./billing");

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

test.failing("two charges at once, with usage arriving between them, charge all of it once", async () => {
  await useTenCredits();
  const { received, answer } = holdFirstAnswer();
  const first = chargeTurn(TURN);
  await received;

  await useTenCredits();
  const second = chargeTurn(TURN);
  await Promise.race([second, Bun.sleep(200)]);
  answer();
  await Promise.all([first, second]);

  expect(await creditsOnBothSides()).toEqual(ALL_CHARGED);
});

test.failing("an event Polar got, but whose answer was lost, is sent again as it was", async () => {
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
