import {
  MessageRole,
  type Mode,
  type Prisma,
  prisma,
  SessionEventKind,
  toJsonPayload,
} from "@newcode/db";
import { generateId, type ModelMessage } from "ai";
import type {
  ChatError,
  CodingModelConfig,
  CodingModelId,
  HistoryAnchor,
  ModelCost,
  Mode as NewcodeMode,
  TokenUsage,
} from "newcode-ai";
import {
  type CodingAgentUIMessage,
  compactedHistory,
  compactSession,
  estimateTokens,
  toChatError,
  toModelHistory,
} from "newcode-ai/server";
import {
  createSessionTally,
  recordChildUsage,
  recordSideUsage,
} from "./billing";
import { lockIfLive } from "./live-session";
import { fromDbMode } from "./mode-mapping";
import { locateCompaction, type StoredCompaction } from "./stored-compaction";

/** After a failed summary, wait this long before trying another. */
const FAILURE_COOLDOWN_MS = 5 * 60_000;

export type SessionHistory = {
  messages: ModelMessage[];
  anchors: HistoryAnchor[];
  compaction: StoredCompaction | null;
};

/**
 * The model messages for what the client sent, with the session's latest
 * compaction and notes where the user switched mode. Modes and the compaction
 * come from the database: one the client sends
 * is ignored, and one whose place is missing from the sent history (an old
 * client, a trimmed list) doesn't apply.
 *
 * `newMessage` is the one being sent now, whose mode isn't stored yet, and the
 * agent from a file that it is for.
 */
export async function loadSessionHistory(
  sessionId: string,
  uiMessages: readonly CodingAgentUIMessage[],
  newMessage?: { id: string; mode: NewcodeMode; agent: string | null },
): Promise<SessionHistory> {
  const [stored, row] = await Promise.all([
    prisma.message.findMany({
      where: { sessionId },
      select: { id: true, mode: true },
    }),
    prisma.message.findFirst({
      where: { sessionId, role: MessageRole.system },
      orderBy: { createdAt: "desc" },
      select: { payload: true },
    }),
  ]);
  const modes = new Map(stored.map(({ id, mode }) => [id, fromDbMode(mode)]));
  if (newMessage !== undefined && !modes.has(newMessage.id)) {
    modes.set(newMessage.id, newMessage.mode);
  }
  const history = await toModelHistory(
    uiMessages,
    modes,
    newMessage === undefined ? null : newMessage.agent,
  );
  return {
    ...history,
    compaction: locateCompaction(row?.payload, history.anchors),
  };
}

export type StoreCompactionResult =
  | {
      ok: true;
      compaction: StoredCompaction;
      message: CodingAgentUIMessage;
      /** What writing the summary cost. */
      cost: ModelCost;
    }
  | { ok: false; reason: "nothing_to_compact" }
  | {
      ok: false;
      reason: "failed";
      error: ChatError;
      /** The same for one that can't be used; null if none was written. */
      cost: ModelCost | null;
    };

/**
 * Summarizes a session's older history and stores the result. For a
 * subagent's session, `paidBy` is its parent's session and turn.
 */
export async function compactStoredSession({
  session,
  history,
  model,
  mode,
  minSummarizedTokens,
  paidBy = null,
  abortSignal,
}: {
  session: { id: string };
  history: SessionHistory;
  model: CodingModelConfig;
  mode: Mode;
  minSummarizedTokens?: number;
  paidBy?: { sessionId: string; turnId: string } | null;
  abortSignal: AbortSignal;
}): Promise<StoreCompactionResult> {
  const result = await compactSession({
    messages: history.messages,
    model,
    previous: history.compaction,
    abortSignal,
    ...(minSummarizedTokens === undefined ? {} : { minSummarizedTokens }),
  });
  if (!result.ok) {
    if (result.reason === "nothing_to_compact") {
      return result;
    }
    const { cost } = result;
    if (cost !== null) {
      await prisma.$transaction((db) =>
        recordCompaction(db, session.id, paidBy, cost),
      );
    }
    const error = toChatError(result.error);
    if (!abortSignal.aborted) {
      await prisma.sessionEvent.create({
        data: {
          sessionId: session.id,
          kind: SessionEventKind.stream_error,
          payload: {
            source: "compaction",
            kind: error.kind,
            message: error.message,
          },
        },
      });
    }
    return {
      ok: false,
      reason: "failed",
      error,
      cost:
        cost === null
          ? null
          : { modelId: cost.modelId, costUsd: cost.usage.costUsd },
    };
  }

  const keepFrom = history.anchors[result.compaction.keepFrom];
  if (keepFrom === undefined) {
    throw new Error("compaction cut falls outside the history");
  }
  const id = generateId();
  const cost = { modelId: result.modelId, costUsd: result.usage.costUsd };
  const sessionCredits = await createSessionTally(
    paidBy === null ? session.id : paidBy.sessionId,
    null,
  );
  const message: CodingAgentUIMessage = {
    id,
    role: "system",
    parts: [{ type: "text", text: result.compaction.summary }],
    metadata: {
      usage: result.usage,
      contextTokens: estimateTokens(
        compactedHistory(history.messages, result.compaction),
      ),
      sessionCredits: sessionCredits(cost),
      compactionId: id,
      compaction: { keepFrom },
    },
  };
  await prisma.$transaction(async (db) => {
    // First, also for the order of locks: see `recordChildUsage`.
    await recordCompaction(db, session.id, paidBy, result);
    // A session deleted meanwhile still pays for its summary, but keeps none.
    if (!(await lockIfLive(db, session.id))) {
      return;
    }
    await db.message.create({
      data: {
        id,
        sessionId: session.id,
        role: MessageRole.system,
        mode,
        model: result.modelId,
        payload: toJsonPayload(message),
        usage: result.usage,
      },
    });
  });
  return {
    ok: true,
    compaction: { ...result.compaction, id },
    message,
    cost,
  };
}

/** What a summary cost, also one that can't be used. */
async function recordCompaction(
  db: Prisma.TransactionClient,
  sessionId: string,
  paidBy: { turnId: string } | null,
  { modelId, usage }: { modelId: CodingModelId; usage: TokenUsage },
): Promise<void> {
  if (paidBy === null) {
    await recordSideUsage(db, sessionId, "compaction", { modelId, usage });
    return;
  }
  await recordChildUsage(
    db,
    { sessionId, parentTurnId: paidBy.turnId },
    "compaction",
    modelId,
    [{ usage, estimated: false }],
  );
}

/**
 * Whether a summary failed recently. Every tool round-trip is a request, so
 * without a pause a broken summarizer would be paid for on each one.
 */
export async function compactionFailedRecently(
  sessionId: string,
): Promise<boolean> {
  const failure = await prisma.sessionEvent.findFirst({
    where: {
      sessionId,
      kind: SessionEventKind.stream_error,
      payload: { path: ["source"], equals: "compaction" },
      createdAt: { gte: new Date(Date.now() - FAILURE_COOLDOWN_MS) },
    },
    select: { id: true },
  });
  return failure !== null;
}
