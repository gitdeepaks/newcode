import {
  type Mode as DbMode,
  Prisma,
  prisma,
  SessionEventKind,
  UsageKind,
} from "@newcode/db";
import {
  type ChatError,
  type CodingModelConfig,
  type CodingModelId,
  creditsForCall,
  creditsForUsage,
  exactCredits,
  exactCreditsForCall,
  MIN_CONTINUED_REPLY_TOKENS,
  MIN_REPLY_TOKENS,
  type ModelCost,
  type TokenUsage,
} from "newcode-ai";
import { z } from "zod";
import { getPaymentsService } from "./payments";

/**
 * Charging a turn, in three steps: refuse it if the user can't cover it,
 * record what each model call used, and send Polar one event when it ends.
 * A turn's id is the id of the user message that started it.
 */

/** A turn silent for this long isn't coming back, so it is charged. */
const ABANDONED_AFTER_MS = 60 * 60_000;

export type Refusal = Extract<
  ChatError,
  { kind: "insufficient_credits" | "budget_exceeded" }
>;

type BilledSession = {
  id: string;
  userId: string;
  budgetCredits: number | null;
};

/** A model call about to be made, and the shortest reply worth making it for. */
type PlannedCall = {
  model: CodingModelConfig;
  contextTokens: number;
  replyTokens: number;
};

export type Admission =
  | {
      ok: true;
      spendableCredits: number;
      /** What `spendableCredits` is the rest of. */
      limitedBy: "balance" | "budget";
    }
  | { ok: false; refusal: Refusal };

/**
 * Whether a turn's next request may go ahead, and what it may spend.
 *
 * It takes credits for what will be sent and a short reply: shorter still
 * for a turn under way, so it isn't stopped with credits in hand. The caller
 * must then keep the reply within `spendableCredits`. A new turn also needs
 * room in the session's budget, and charges turns left open before it. So
 * does a fix round, which the user didn't ask for.
 */
export async function admitTurn(
  session: BilledSession,
  turnId: string,
  {
    isFixRound = false,
    ...call
  }: Omit<PlannedCall, "replyTokens"> & { isFixRound?: boolean },
): Promise<Admission> {
  const underWay = await prisma.turn.findFirst({
    where: { id: turnId, sessionId: session.id },
    select: { id: true },
  });
  if (underWay === null) {
    await chargeEarlierTurns(session, turnId);
    return admitSideCall(session, { ...call, replyTokens: MIN_REPLY_TOKENS });
  }
  const admission = await admitForCredits(session.userId, {
    ...call,
    replyTokens: MIN_CONTINUED_REPLY_TOKENS,
  });
  if (!admission.ok) {
    await chargeTurn(turnId);
    return admission;
  }
  const refusal = isFixRound ? await refuseForBudget(session) : null;
  return refusal === null ? admission : { ok: false, refusal };
}

/**
 * Whether a subagent's next request may go ahead (ADR-0002). Its parent's
 * session pays, so the parent's budget holds before every one of them. A
 * refusal ends only the subagent: the parent's turn goes on, and is charged
 * when that ends.
 */
export async function admitChildRequest(
  parent: BilledSession,
  call: Omit<PlannedCall, "replyTokens">,
): Promise<Admission> {
  const request = { ...call, replyTokens: MIN_CONTINUED_REPLY_TOKENS };
  const admission = await admitForCredits(parent.userId, request);
  if (!admission.ok || parent.budgetCredits === null) {
    return admission;
  }
  const spentCredits = await sessionSpentCredits(parent.id);
  const left = parent.budgetCredits - spentCredits;
  if (left < creditsForCall(request)) {
    return {
      ok: false,
      refusal: budgetExceeded(parent.budgetCredits, spentCredits),
    };
  }
  return left < admission.spendableCredits
    ? { ok: true, spendableCredits: left, limitedBy: "budget" }
    : admission;
}

/** The check for spending that isn't a turn: `/compact`, suggestions, titles. */
export async function admitSideCall(
  session: BilledSession,
  call: PlannedCall,
): Promise<Admission> {
  const admission = await admitForCredits(session.userId, call);
  if (!admission.ok) {
    return admission;
  }
  const refusal = await refuseForBudget(session);
  return refusal === null ? admission : { ok: false, refusal };
}

async function admitForCredits(
  userId: string,
  call: PlannedCall,
): Promise<Admission> {
  const { spendableCredits } = await creditBalance(userId);
  // Not rounded up: with what isn't charged yet, it may still fit into the
  // last credit.
  return spendableCredits >= exactCreditsForCall(call)
    ? { ok: true, spendableCredits, limitedBy: "balance" }
    : {
        ok: false,
        refusal: {
          kind: "insufficient_credits",
          requiredCredits: creditsForCall(call),
          remainingCredits: Math.max(0, Math.floor(spendableCredits)),
          message: "Insufficient credits",
        },
      };
}

/**
 * The user's balance at Polar, and what of it is left to spend: usage not
 * charged yet counts as spent. That can be a part of a credit.
 */
export async function creditBalance(userId: string) {
  const [balance, pendingCredits] = await Promise.all([
    getPaymentsService().getCreditBalance({ externalCustomerId: userId }),
    unchargedCredits(userId),
  ]);
  return { ...balance, spendableCredits: balance.remaining - pendingCredits };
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
    : budgetExceeded(session.budgetCredits, spentCredits);
}

function budgetExceeded(budgetCredits: number, spentCredits: number): Refusal {
  return {
    kind: "budget_exceeded",
    budgetCredits,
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

/**
 * Counts what a session has come to while a turn runs: its other turns, what
 * this one and any waiting side usage have used, and the `request` passed in.
 * What a turn's subagents used is on the turn, so it counts too.
 */
export async function createSessionTally(
  sessionId: string,
  turnId: string | null,
): Promise<(request: ModelCost) => number> {
  const [turns, open] = await Promise.all([
    prisma.turn.aggregate({
      where: { sessionId, ...(turnId === null ? {} : { id: { not: turnId } }) },
      _sum: { credits: true },
    }),
    costByModel(prisma, {
      OR: [
        { sessionId, turnId: null },
        ...(turnId === null ? [] : [{ turnId }]),
      ],
    }),
  ]);
  return (request) =>
    sum(turns._sum.credits) + creditsForUsage([...open, request]);
}

type CallUsage = { modelId: CodingModelId; usage: TokenUsage };

/**
 * Records a compaction, a suggestion or a title. The session's next reply
 * pays for it, so it never makes a charge of its own, nor one for a turn
 * that failed.
 */
export async function recordSideUsage(
  db: Prisma.TransactionClient,
  sessionId: string,
  kind: "compaction" | "suggestion" | "title",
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
    await updateTurnCredits(db, id);
  });
}

/**
 * Records what a subagent's calls used on its parent's turn, compactions
 * too: it has no turn of its own. The turn keeps its mode and model, and is
 * charged when the parent ends it.
 *
 * Takes the turn's row before the session's, like every other writer of
 * both, so it must come first in a transaction.
 */
export async function recordChildUsage(
  db: Prisma.TransactionClient,
  child: { sessionId: string; parentTurnId: string },
  kind: "reply" | "compaction",
  modelId: CodingModelId,
  calls: readonly { usage: TokenUsage; estimated: boolean }[],
): Promise<void> {
  const used = calls.filter(({ usage }) => usage.costUsd > 0);
  if (used.length === 0) {
    return;
  }
  const { sessionId, parentTurnId: turnId } = child;
  await lockTurn(db, turnId);
  for (const call of used) {
    await addRecord(db, sessionId, {
      ...call,
      modelId,
      kind: UsageKind[kind],
      turnId,
    });
  }
  await updateTurnCredits(db, turnId);
}

/** Holds the turn's row until the transaction ends. */
export async function lockTurn(
  db: Prisma.TransactionClient,
  turnId: string,
): Promise<void> {
  await db.$queryRaw`SELECT "id" FROM "Turn" WHERE "id" = ${turnId} FOR UPDATE`;
}

/** Rounds up once for the whole turn. Its row must be locked. */
async function updateTurnCredits(
  db: Prisma.TransactionClient,
  id: string,
): Promise<void> {
  await db.turn.update({
    where: { id },
    data: { credits: creditsForUsage(await costByModel(db, { turnId: id })) },
  });
}

/** An event for Polar, and the ids of the usage records it covers. */
const pendingChargeSchema = z.object({
  event: z.object({
    externalCustomerId: z.string(),
    credits: z.number(),
    eventId: z.string(),
    metadata: z.record(z.string(), z.union([z.string(), z.number()])),
  }),
  recordIds: z.array(z.string()),
});

type PendingCharge = z.infer<typeof pendingChargeSchema>;

/**
 * Sends Polar what a turn used since its last event. A turn that goes on
 * after it was charged, as in a fix round, so has several, which add up to
 * its real credits, tokens and cost.
 *
 * Each event is saved before it is sent, and cleared once Polar has it. So
 * charges that overlap, or that follow a crash or a lost answer, all send the
 * same event, which Polar counts once. Usage that arrives meanwhile gets the
 * next event. A failure is logged and left for {@link chargeEarlierTurns}.
 */
export async function chargeTurn(turnId: string): Promise<void> {
  try {
    let charge = await nextCharge(turnId);
    while (charge !== null) {
      await getPaymentsService().ingestUsage(charge.event);
      await settleCharge(turnId, charge);
      charge = await nextCharge(turnId);
    }
  } catch (error) {
    await logFailedCharge(turnId, error);
  }
}

/** The saved charge, or else a new one, now saved; null if nothing is new. */
async function nextCharge(turnId: string): Promise<PendingCharge | null> {
  return prisma.$transaction(async (db) => {
    // So the credits are for exactly these records, and only one is saved.
    await lockTurn(db, turnId);
    const turn = await db.turn.findUnique({
      where: { id: turnId },
      include: {
        session: { select: { userId: true } },
        usage: {
          where: { reportedAt: null },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
      },
    });
    if (turn === null) {
      return null;
    }
    if (turn.pendingCharge !== null) {
      return pendingChargeSchema.parse(turn.pendingCharge);
    }
    const { usage } = turn;
    // Never less than none: prices can drop while a turn is under way.
    const credits = Math.max(0, turn.credits - turn.chargedCredits);
    const [first] = usage;
    if (credits === 0 && first === undefined) {
      return null;
    }
    const total = (field: UsageField) =>
      usage
        .reduce((sum, record) => sum.plus(record[field]), NOTHING)
        .toNumber();
    const charge: PendingCharge = {
      event: {
        externalCustomerId: turn.session.userId,
        credits,
        // The next charge needs another id, or Polar would ignore it. Usage
        // too small for a credit leaves `chargedCredits` as it is, so its id
        // comes from the records.
        eventId:
          credits === 0 && first !== undefined
            ? `${turn.id}:${first.id}`
            : `${turn.id}:${turn.chargedCredits}`,
        metadata: {
          sessionId: turn.sessionId,
          turnId: turn.id,
          modelId: turn.model,
          mode: turn.mode,
          inputTokens: total("inputTokens"),
          cachedInputTokens: total("cachedInputTokens"),
          cacheWriteTokens: total("cacheWriteTokens"),
          outputTokens: total("outputTokens"),
          reasoningTokens: total("reasoningTokens"),
          costUsd: total("costUsd"),
        },
      },
      recordIds: usage.map(({ id }) => id),
    };
    await db.turn.update({
      where: { id: turnId },
      // The turn itself isn't active again, so it stays as abandoned as it was.
      data: { pendingCharge: charge, updatedAt: turn.updatedAt },
    });
    return charge;
  });
}

/** Marks what Polar has counted, unless another charge already did. */
async function settleCharge(
  turnId: string,
  { event, recordIds }: PendingCharge,
): Promise<void> {
  await prisma.$transaction(async (db) => {
    const { count } = await db.turn.updateMany({
      where: {
        id: turnId,
        pendingCharge: { path: ["event", "eventId"], equals: event.eventId },
      },
      data: {
        chargedCredits: { increment: event.credits },
        pendingCharge: Prisma.DbNull,
      },
    });
    if (count > 0) {
      await db.usageRecord.updateMany({
        where: { id: { in: recordIds } },
        data: { reportedAt: new Date() },
      });
    }
  });
}

async function logFailedCharge(turnId: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  const turn = await prisma.turn.findUnique({
    where: { id: turnId },
    select: { sessionId: true },
  });
  if (turn === null) {
    return;
  }
  await prisma.sessionEvent.create({
    data: {
      sessionId: turn.sessionId,
      kind: SessionEventKind.stream_error,
      payload: { message, source: "usage_ingestion" },
    },
  });
}

type UsageField =
  | "inputTokens"
  | "cachedInputTokens"
  | "cacheWriteTokens"
  | "outputTokens"
  | "reasoningTokens"
  | "costUsd";

// Costs are added up as decimals: as floats, cents would drift.
const NOTHING = new Prisma.Decimal(0);

/**
 * Charges turns that never got to their end: the CLI quit or was stopped
 * while a tool ran, or Polar was down. Called when a new turn starts, which
 * ends any other in its session. Other sessions may be open elsewhere, so
 * theirs are left alone until they go quiet, or are deleted.
 */
async function chargeEarlierTurns(
  { id: sessionId, userId }: BilledSession,
  turnId: string,
): Promise<void> {
  const turns = await prisma.turn.findMany({
    where: {
      id: { not: turnId },
      session: { userId },
      usage: { some: { reportedAt: null } },
      OR: [
        { sessionId },
        { updatedAt: { lt: new Date(Date.now() - ABANDONED_AFTER_MS) } },
        // A deleted session takes no more turns.
        { session: { deletedAt: { not: null } } },
      ],
    },
    select: { id: true },
  });
  await Promise.all(turns.map(({ id }) => chargeTurn(id)));
}

/** Charges each of a session's turns for what Polar doesn't know yet. */
export async function chargeSessionTurns(sessionId: string): Promise<void> {
  const turns = await prisma.turn.findMany({
    where: { sessionId, usage: { some: { reportedAt: null } } },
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
    costByModel(prisma, { session, turnId: null }),
  ]);
  return (
    sum(turns._sum.credits) -
    sum(turns._sum.chargedCredits) +
    // The next turn pays for it, and is rounded up as a whole. Rounded up here
    // too, a title for a tenth of a credit would hold back a whole one.
    exactCredits(sideUsage)
  );
}

/** Margins are per model, so costs are added up per model. */
async function costByModel(
  db: Prisma.TransactionClient,
  where: Prisma.UsageRecordWhereInput,
): Promise<ModelCost[]> {
  const rows = await db.usageRecord.groupBy({
    by: ["model"],
    where,
    _sum: { costUsd: true },
  });
  return rows.map(({ model, _sum }) => ({
    modelId: model,
    costUsd: sum(_sum.costUsd),
  }));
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
