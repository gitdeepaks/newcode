import { z } from "zod";

/**
 * What stands in for a tool result that never arrived: the turn was stopped,
 * or the CLI closed, before one was stored. The call may still have done its
 * work, so this says only what is known.
 */
export const NO_RESULT_RECORDED =
  "No result was recorded. It may have run partly or completely. Check the current state before repeating it.";

/** A call with its whole input and no result. One cut off midway never ran. */
const unansweredCallSchema = z.looseObject({
  type: z.templateLiteral(["tool-", z.string()]),
  state: z.literal("input-available"),
});
/**
 * Never ran, so nothing is lost with it. `v0.6.0` doesn't know the tool and
 * refuses the whole session over one.
 */
const cutOffTaskSchema = z.looseObject({
  type: z.literal("tool-task"),
  state: z.literal("input-streaming"),
});
const messageSchema = z.looseObject({ parts: z.array(z.unknown()) });

/**
 * A stored message with an answer to each tool call that has none. Without
 * one, providers refuse the history, and a CLI that doesn't know the tool
 * can't open the session.
 */
export function withCallsAnswered(message: unknown): unknown {
  const parsed = messageSchema.safeParse(message);
  if (!parsed.success) {
    return message;
  }
  return {
    ...parsed.data,
    parts: parsed.data.parts
      .filter((part) => !cutOffTaskSchema.safeParse(part).success)
      .map((part) => {
        const call = unansweredCallSchema.safeParse(part);
        return call.success
          ? {
              ...call.data,
              state: "output-error",
              errorText: NO_RESULT_RECORDED,
            }
          : part;
      }),
  };
}
