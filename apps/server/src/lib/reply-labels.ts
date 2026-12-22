import type { MessageRole } from "@newcode/db";
import type { Mode } from "newcode-ai";
import { z } from "zod";

/** A reply that has metadata, which is where its labels go. */
const replyPayloadSchema = z.looseObject({
  metadata: z.looseObject({
    mode: z.unknown().optional(),
    modelId: z.unknown().optional(),
    durationMs: z.unknown().optional(),
  }),
});

type StoredMessage = {
  role: MessageRole;
  mode: Mode;
  model: string | null;
  createdAt: Date;
  payload: unknown;
};

/**
 * Stored payloads, in order, with each reply's labels: its mode, model and
 * duration. The server stamps them as it streams; a reply stored before that
 * gets them from its row, and its duration from when the user's message
 * before it was stored. A reply without metadata predates usage, and stays
 * as it is.
 */
export function withReplyLabels(records: readonly StoredMessage[]): unknown[] {
  let askedAt: Date | null = null;
  return records.map(({ role, mode, model, createdAt, payload }) => {
    if (role === "user") {
      askedAt = createdAt;
      return payload;
    }
    const reply = replyPayloadSchema.safeParse(payload);
    if (role !== "assistant" || !reply.success) {
      return payload;
    }
    const { metadata } = reply.data;
    return {
      ...reply.data,
      metadata: {
        ...metadata,
        mode: metadata.mode ?? mode,
        ...(metadata.modelId !== undefined || model === null
          ? {}
          : { modelId: model }),
        ...(metadata.durationMs !== undefined || askedAt === null
          ? {}
          : {
              durationMs: Math.max(0, createdAt.getTime() - askedAt.getTime()),
            }),
      },
    };
  });
}
