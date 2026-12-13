import {
  type Mode as DbMode,
  type Prisma,
  prisma,
  SessionEventKind,
  UsageKind,
} from "@newcode/db";
import {
  type ChatError,
  type CodingModelConfig,
  type CodingModelId,
  creditsForUsage,
  type TokenUsage,
} from "newcode-ai";
import { getPaymentsService } from "./payments";

/**
 * Charging a turn, in three steps: refuse it if the user can't cover it,
 * record what each model call used, and send Polar one event when it ends.
 * A turn's id is the id of the user message that started it.
 */

/** A turn silent for this long isn't coming back, so it is charged. */
const ABANDONED_AFTER_MS = 60 * 60_000;

/** Credits to keep a turn going. Starting one takes `minimumCredits`. */
const CREDITS_TO_CONTINUE = 1;

type Refusal = Extract<
  ChatError,
  { kind: "insufficient_credits" | "budget_exceeded" }
>;

type BilledSession = {
  id: string;
  userId: string;
  budgetCredits: number | null;
};

/**
 * Why a turn's next request may not go ahead, or null if it may.
 *
 * Starting a turn takes enough credits for the model's dearest call, and
 * room in the session's budget. It also charges turns left open before it.
 * A turn under way only needs some credit left, so it isn't cut off with
 * credits in hand; one call's cost is the most it can overdraw.
 */
export async function admitTurn(
  session: BilledSession,
  turnId: string,
  model: CodingModelConfig,
): Promise<Refusal | null> {
  const underWay = await prisma.turn.findFirst({
    where: { id: turnId, sessionId: session.id },
    select: { id: true },
  });
  if (underWay === null) {
    await chargeEarlierTurns(session, turnId);
    return admitSideCall(session, model);
  }
  const refusal = await refuseForCredits(session.userId, CREDITS_TO_CONTINUE);
  if (refusal !== null) {
    await chargeTurn(turnId);
  }
  return refusal;
}

/** The check for spending that isn't a turn: `/compact` and suggestions. */
export async function admitSideCall(
  session: BilledSession,
  model: CodingModelConfig,
): Promise<Refusal | null> {
  return (
    (await refuseForCredits(session.userId, model.creditCost.minimumCredits)) ??
    (await refuseForBudget(session))
  );
}

/** What the user has used but not yet been charged counts as spent. */
async function refuseForCredits(
  userId: string,
  requiredCredits: number,
): Promise<Refusal | null> {
  const [balance, pendingCredits] = await Promise.all([
    getPaymentsService().getCreditBalance({ externalCustomerId: userId }),
    unchargedCredits(userId),
  ]);
  const remainingCredits = balance.remaining - pendingCredits;
  return remainingCredits >= requiredCredits
    ? null
    : {
        kind: "insufficient_credits",
        requiredCredits,
        remainingCredits,
        message: "Insufficient credits",
      };
}

async function refuseForBudget(
  session: BilledSession,
): Promise<Refusal | null> {
  if (session.budgetCredits === null) {
    return null;
  }
  const spentCredits = await sessionSpentCredits(session.id);
  return spentCredits < session.budgetCredits
    ? null
    : {
        kind: "budget_exceeded",
        budgetCredits: session.budgetCredits,
        spentCredits,
        message: "Session budget reached",
      };
}

/** Credits the session's turns have come to, charged or not. */
export async function sessionSpentCredits(sessionId: string): Promise<number> {
  const { _sum } = await prisma.turn.aggregate({
    where: { sessionId },
    _sum: { credits: true },
  });
  return sum(_sum.credits);
}

type CallUsage = { modelId: CodingModelId; usage: TokenUsage };

/**
 * Records a compaction or a suggestion. The session's next reply pays for
 * it, so it never makes a charge of its own, nor one for a turn that failed.
 */
export async function recordSideUsage(
  db: Prisma.TransactionClient,
  sessionId: string,
  kind: "compaction" | "suggestion",
  call: CallUsage,
): Promise<void> {
  await addRecord(db, sessionId, { ...call, kind: UsageKind[kind] });
}

/**
 * Records what a request's calls used, and adds it to the turn along with
 * the side usage waiting for one. A request the model never answered has no
 * usage and leaves no trace.
 */
export async function recordReplyUsage(
  turn: { id: string; sessionId: string; mode: DbMode },
  modelId: CodingModelId,
  calls: readonly { usage: TokenUsage; estimated: boolean }[],
): Promise<void> {
  const used = calls.filter(({ usage }) => usage.costUsd > 0);
  if (used.length === 0) {
    return;
  }
  const { id, sessionId, mode } = turn;
  await prisma.$transaction(async (db) => {
    // Also locks the row, so the sum below can't miss a parallel request's.
    await db.turn.upsert({
      where: { id },
      create: { id, sessionId, mode, model: modelId },
      update: { mode, model: modelId },
    });
    for (const call of used) {
      await addRecord(db, sessionId, {
        ...call,
        modelId,
        kind: UsageKind.reply,
        turnId: id,
      });
    }
    await db.usageRecord.updateMany({
      where: { sessionId, turnId: null },
      data: { turnId: id },
    });
    const { _sum } = await db.usageRecord.aggregate({
      where: { turnId: id },
      _sum: { costUsd: true },
    });
    await db.turn.update({
      where: { id },
      data: { credits: creditsForUsage({ costUsd: sum(_sum.costUsd) }) },
    });
  });
}

/**
 * Sends Polar what a turn used, as one event. Safe to repeat: a turn with
 * nothing new to charge is skipped, and a failed send is logged and left for
 * {@link chargeEarlierTurns}.
 */
export async function chargeTurn(turnId: string): Promise<void> {
  const turn = await prisma.turn.findUnique({
    where: { id: turnId },
    include: { session: { select: { userId: true } } },
  });
  if (turn === null || turn.credits <= turn.chargedCredits) {
    return;
  }
  const { _sum: used } = await prisma.usageRecord.aggregate({
    where: { turnId },
    _sum: {
      inputTokens: true,
      cachedInputTokens: true,
      cacheWriteTokens: true,
      outputTokens: true,
      reasoningTokens: true,
      costUsd: true,
    },
  });
  try {
    await getPaymentsService().ingestUsage({
      externalCustomerId: turn.session.userId,
      credits: turn.credits - turn.chargedCredits,
      // A turn charged early (see `chargeEarlierTurns`) that then went on
      // is charged again, for the rest, under a new id.
      eventId: `${turn.id}:${turn.chargedCredits}`,
      metadata: {
        sessionId: turn.sessionId,
        turnId: turn.id,
        modelId: turn.model,
        mode: turn.mode,
        inputTokens: sum(used.inputTokens),
        cachedInputTokens: sum(used.cachedInputTokens),
        cacheWriteTokens: sum(used.cacheWriteTokens),
        outputTokens: sum(used.outputTokens),
        reasoningTokens: sum(used.reasoningTokens),
        costUsd: sum(used.costUsd),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.sessionEvent.create({
      data: {
        sessionId: turn.sessionId,
        kind: SessionEventKind.stream_error,
        payload: { message, source: "usage_ingestion" },
      },
    });
    return;
  }
  // Marked only once Polar has it: a crash in between sends the same event
  // again, which Polar ignores.
  await prisma.turn.updateMany({
    where: { id: turn.id, chargedCredits: turn.chargedCredits },
    data: { chargedCredits: turn.credits },
  });
}

/**
 * Charges turns that never got to their end: the CLI quit or was stopped
 * while a tool ran, or Polar was down. Called when a new turn starts, which
 * ends any other in its session. Other sessions may be open elsewhere, so
 * theirs are left alone until they go quiet.
 */
async function chargeEarlierTurns(
  { id: sessionId, userId }: BilledSession,
  turnId: string,
): Promise<void> {
  const turns = await prisma.turn.findMany({
    where: {
      id: { not: turnId },
      session: { userId },
      credits: { gt: prisma.turn.fields.chargedCredits },
      OR: [
        { sessionId },
        { updatedAt: { lt: new Date(Date.now() - ABANDONED_AFTER_MS) } },
      ],
    },
    select: { id: true },
  });
  await Promise.all(turns.map(({ id }) => chargeTurn(id)));
}

/** What the user has used and Polar doesn't know about yet. */
async function unchargedCredits(userId: string): Promise<number> {
  const session = { userId };
  const [turns, sideUsage] = await Promise.all([
    prisma.turn.aggregate({
      where: { session, credits: { gt: prisma.turn.fields.chargedCredits } },
      _sum: { credits: true, chargedCredits: true },
    }),
    prisma.usageRecord.aggregate({
      where: { session, turnId: null },
      _sum: { costUsd: true },
    }),
  ]);
  return (
    sum(turns._sum.credits) -
    sum(turns._sum.chargedCredits) +
    creditsForUsage({ costUsd: sum(sideUsage._sum.costUsd) })
  );
}

async function addRecord(
  db: Prisma.TransactionClient,
  sessionId: string,
  {
    kind,
    modelId,
    usage,
    estimated = false,
    turnId = null,
  }: CallUsage & {
    kind: UsageKind;
    estimated?: boolean;
    turnId?: string | null;
  },
): Promise<void> {
  await db.usageRecord.create({
    data: { ...usage, sessionId, turnId, kind, model: modelId, estimated },
  });
  await db.session.update({
    where: { id: sessionId },
    data: { totalCostUsd: { increment: usage.costUsd } },
  });
}

/** The database's sum of a column, which is null when no rows match. */
function sum(total: number | Prisma.Decimal | null): number {
  return total === null ? 0 : Number(total);
}
