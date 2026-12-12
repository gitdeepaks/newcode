import {
  MessageRole,
  type Mode,
  prisma,
  SessionEventKind,
  toJsonPayload,
} from "@newcode/db";
import { generateId, type ModelMessage } from "ai";
import type { ChatError, CodingModelConfig, HistoryAnchor } from "newcode-ai";
import {
  type CodingAgentUIMessage,
  compactedHistory,
  compactSession,
  estimateTokens,
  toChatError,
  toModelHistory,
} from "newcode-ai/server";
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
 */
export async function loadSessionHistory(
  sessionId: string,
  uiMessages: readonly CodingAgentUIMessage[],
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
  const history = await toModelHistory(
    uiMessages,
    new Map(stored.map(({ id, mode }) => [id, fromDbMode(mode)])),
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
      sessionCostUsd: number;
    }
  | { ok: false; reason: "nothing_to_compact" }
  | { ok: false; reason: "failed"; error: ChatError };

/** Summarizes a session's older history and stores the result. */
export async function compactStoredSession({
  session,
  history,
  model,
  mode,
  minSummarizedTokens,
  abortSignal,
}: {
  session: { id: string; costUsd: number };
  history: SessionHistory;
  model: CodingModelConfig;
  mode: Mode;
  minSummarizedTokens?: number;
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
    return { ok: false, reason: "failed", error };
  }

  const keepFrom = history.anchors[result.compaction.keepFrom];
  if (keepFrom === undefined) {
    throw new Error("compaction cut falls outside the history");
  }
  const id = generateId();
  const sessionCostUsd = session.costUsd + result.usage.costUsd;
  const message: CodingAgentUIMessage = {
    id,
    role: "system",
    parts: [{ type: "text", text: result.compaction.summary }],
    metadata: {
      usage: result.usage,
      contextTokens: estimateTokens(
        compactedHistory(history.messages, result.compaction),
      ),
      sessionCostUsd,
      compactionId: id,
      compaction: { keepFrom },
    },
  };
  await prisma.$transaction([
    prisma.message.create({
      data: {
        id,
        sessionId: session.id,
        role: MessageRole.system,
        mode,
        model: result.modelId,
        payload: toJsonPayload(message),
        usage: result.usage,
      },
    }),
    prisma.session.update({
      where: { id: session.id },
      data: { totalCostUsd: { increment: result.usage.costUsd } },
    }),
  ]);
  return {
    ok: true,
    compaction: { ...result.compaction, id },
    message,
    sessionCostUsd,
  };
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
