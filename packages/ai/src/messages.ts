import { isToolUIPart, type UIMessage } from "ai";
import { z } from "zod";
import { withoutShownFiles } from "./tools/assert-seen";

const emptyMessageSchema = z.object({ parts: z.array(z.unknown()).length(0) });

/**
 * On the reply to a new message, if the session has others that the request
 * didn't: they were sent from another window, or their reply got lost.
 */
export const BEHIND_HEADER = "x-newcode-behind";

/** The longest title a session can have. */
export const MAX_TITLE_CHARS = 120;

/**
 * True for a UI message with no parts. An assistant turn cancelled before its
 * first chunk leaves one behind, and it says nothing to the model. Malformed messages are not "empty": they stay in place so
 * validation can report them.
 */
export function isEmptyMessage(message: unknown): boolean {
  return emptyMessageSchema.safeParse(message).success;
}

/** Drops the empty messages that cancelled turns leave in a history. */
export function withoutEmptyMessages<T>(messages: T[]): T[] {
  return messages.filter((message) => !isEmptyMessage(message));
}

/**
 * A reply as it is stored. A refused edit gives the model the file, which the
 * CLI keeps for as long as it runs. A session opened again starts with no
 * file read, so it doesn't need the text (ADR-0018).
 */
export function toStoredReply<T extends UIMessage>(reply: T): T {
  return {
    ...reply,
    parts: reply.parts.map((part) =>
      isToolUIPart(part) && part.state === "output-error"
        ? { ...part, errorText: withoutShownFiles(part.errorText) }
        : part,
    ),
  };
}
