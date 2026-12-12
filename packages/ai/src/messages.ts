import { z } from "zod";

const emptyMessageSchema = z.object({ parts: z.array(z.unknown()).length(0) });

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
