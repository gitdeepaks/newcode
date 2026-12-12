import { type HistoryAnchor, messageMetadataSchema } from "newcode-ai";
import type { CodingAgentUIMessage, Compaction } from "newcode-ai/server";
import { z } from "zod";

/** A compaction as stored: a system message whose text is the summary. */
const compactionPayloadSchema = z.object({
  id: z.string().min(1),
  parts: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
  metadata: messageMetadataSchema.required({ compaction: true }),
});

/** A stored compaction, located in the history the client sent. */
export type StoredCompaction = Compaction & { id: string };

/**
 * Reads a stored compaction and finds its place in the history. Null if
 * there is none, or if that place isn't in `anchors`.
 */
export function locateCompaction(
  payload: unknown,
  anchors: readonly HistoryAnchor[],
): StoredCompaction | null {
  const stored = compactionPayloadSchema.safeParse(payload);
  if (!stored.success) {
    return null;
  }
  const { id, parts, metadata } = stored.data;
  const { messageId, offset } = metadata.compaction.keepFrom;
  const keepFrom = anchors.findIndex(
    (anchor) => anchor.messageId === messageId && anchor.offset === offset,
  );
  return keepFrom === -1 ? null : { id, summary: parts[0].text, keepFrom };
}

/**
 * The provider's latest token count for this history, as recorded on the
 * last reply. Null if that count predates the compaction in force.
 */
export function reportedContextTokens(
  uiMessages: readonly CodingAgentUIMessage[],
  compaction: StoredCompaction | null,
): number | null {
  const metadata = uiMessages.findLast(
    (message) => message.role === "assistant" && message.metadata !== undefined,
  )?.metadata;
  const currentId = compaction === null ? null : compaction.id;
  return metadata?.compactionId === currentId ? metadata.contextTokens : null;
}
