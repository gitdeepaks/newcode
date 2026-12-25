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
  MIN_CONTINUED_REPLY_TOKENS,
  MIN_REPLY_TOKENS,
  type ModelCost,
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
  const requiredCredits = creditsForCall(call);
  return spendableCredits >= requiredCredits
    ? { ok: true, spendableCredits, limitedBy: "balance" }
    : {
        ok: false,
        refusal: {
          kind: "insufficient_credits",
          requiredCredits,
          remainingCredits: spendableCredits,
          message: "Insufficient credits",
        },
      };
}

/**
 * The user's balance at Polar, and what of it is left to spend: usage not
 * charged yet counts as spent.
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

/**
 * Sends Polar, as one event, what a turn used since its last one. A turn that
 * goes on after it was charged, as in a fix round, so has several, which add
 * up to its real credits, tokens and cost. Safe to repeat: a turn with nothing
 * new is skipped, and a failed send is logged and left for
 * {@link chargeEarlierTurns}.
 */
export async function chargeTurn(turnId: string): Promise<void> {
  // One snapshot, so the credits are for exactly these records.
  const turn = await prisma.$transaction(
    (db) =>
      db.turn.findUnique({
        where: { id: turnId },
        include: {
          session: { select: { userId: true } },
          usage: {
            where: { reportedAt: null },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          },
        },
      }),
    { isolationLevel: "RepeatableRead" },
  );
  if (turn === null) {
    return;
  }
  const { usage } = turn;
  // Never less than none: prices can drop while a turn is under way.
  const credits = Math.max(0, turn.credits - turn.chargedCredits);
  const [first] = usage;
  if (credits === 0 && first === undefined) {
    return;
  }
  const total = (field: UsageField) =>
    usage.reduce((sum, record) => sum.plus(record[field]), NOTHING).toNumber();
  try {
    await getPaymentsService().ingestUsage({
      externalCustomerId: turn.session.userId,
      credits,
      // The next charge needs another id, or Polar would ignore it. Usage too
      // small for a credit leaves `chargedCredits` as it is, so its id comes
      // from the records.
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
  await prisma.$transaction([
    prisma.usageRecord.updateMany({
      where: { id: { in: usage.map(({ id }) => id) } },
      data: { reportedAt: new Date() },
    }),
    prisma.turn.updateMany({
      where: { id: turn.id, chargedCredits: turn.chargedCredits },
      data: { chargedCredits: turn.chargedCredits + credits },
    }),
  ]);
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
    creditsForUsage(sideUsage)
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
