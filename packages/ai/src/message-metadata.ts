import { z } from "zod";
import { DEFINITION_NAME } from "./definitions/definition-name";
import { modeSchema } from "./modes";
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
  /**
   * Credits the session has come to, this message included. Missing on
   * messages from before charges had a margin.
   */
  sessionCredits: z.number().int().nonnegative().optional(),
  /**
   * Set when a limit ended the reply before the model did: the user's
   * balance, the most the model can write, or, for a subagent, what is left
   * of its parent's budget. The turn ends there, and a tool call the limit
   * cut into was not run.
   */
  cutOffBy: z.enum(["balance", "model_limit", "budget"]).optional(),
  /**
   * The compaction the model saw when it produced `contextTokens`; null for
   * none. A count from before the latest compaction is out of date.
   */
  compactionId: z.string().min(1).nullable(),
  /**
   * The mode the reply was written in, and the model that wrote it: a model
   * that left the registry is still named. Missing on replies stored before
   * the server stamped them, unless the server fills them in on load.
   */
  mode: modeSchema.optional(),
  /** The agent that wrote it, if it is from a file; `mode` is its Base Mode. */
  agent: z.string().regex(DEFINITION_NAME).optional(),
  modelId: z.string().min(1).optional(),
  /**
   * Set on a subagent's reply to its last request, in which it had to write
   * its report whether its work was done or not.
   */
  isLastRequest: z.literal(true).optional(),
  /** From the user's message to the end of the reply's latest model call. */
  durationMs: z.number().int().nonnegative().optional(),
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
