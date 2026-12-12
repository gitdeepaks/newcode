import { z } from "zod";
import { tokenUsageSchema } from "./usage";

/**
 * What the server attaches to a message: usage on every reply, plus where
 * the kept history starts on a compaction.
 */
export const messageMetadataSchema = z.object({
  /** Summed over every model call behind this message. */
  usage: tokenUsageSchema,
  /**
   * Tokens in the conversation as of this message: the last model call's
   * input plus its output, as the provider reported them. On a compaction it
   * is an estimate until the next reply.
   */
  contextTokens: z.number().int().nonnegative(),
  /** Provider cost of the session up to and including this message. */
  sessionCostUsd: z.number().nonnegative(),
  /**
   * The compaction the model saw when it produced `contextTokens`; null for
   * none. A count from before the latest compaction is out of date.
   */
  compactionId: z.string().min(1).nullable(),
  /** Only on a compaction message. */
  compaction: z
    .object({
      /** The first message kept verbatim after the summary. */
      keepFrom: z.object({
        messageId: z.string().min(1),
        /** Position among the model messages that UI message converts to. */
        offset: z.number().int().nonnegative(),
      }),
    })
    .optional(),
});

export type MessageMetadata = z.infer<typeof messageMetadataSchema>;

/** Where a model message sits in the stored history. */
export type HistoryAnchor = NonNullable<
  MessageMetadata["compaction"]
>["keepFrom"];
