import { z } from "zod";

const emptyMessageSchema = z.object({ parts: z.array(z.unknown()).length(0) });

/**
 * True for a UI message with no parts. An assistant turn cancelled before its
 * first chunk leaves one behind, and AI SDK validation rejects any history
 * that contains it. Malformed messages are not "empty": they stay in place so
 * validation can report them.
 */
export function isEmptyMessage(message: unknown): boolean {
  return emptyMessageSchema.safeParse(message).success;
}

/** Drops empty messages so a history with a cancelled turn stays valid. */
export function withoutEmptyMessages<T>(messages: T[]): T[] {
  return messages.filter((message) => !isEmptyMessage(message));
}
