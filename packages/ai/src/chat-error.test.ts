import { describe, expect, test } from "bun:test";
import { describeChatError, parseChatError } from "./chat-error";

describe("parseChatError", () => {
  test("reads a ChatError from a JSON error message", () => {
    expect(
      parseChatError(
        '{"kind":"rate_limited","retryAfterSeconds":100,"message":"Rate limited"}',
      ),
    ).toEqual({
      kind: "rate_limited",
      retryAfterSeconds: 100,
      message: "Rate limited",
    });
  });

  test("returns null for plain text or other JSON", () => {
    expect(parseChatError("Insufficient credits")).toBeNull();
    expect(parseChatError('{"error":"Session not found"}')).toBeNull();
  });
});

describe("describeChatError", () => {
  test("says when to retry a rate limit", () => {
    expect(
      describeChatError({
        kind: "rate_limited",
        retryAfterSeconds: 100,
        message: "Rate limited",
      }).description,
    ).toBe(
      "The model provider is limiting requests. Try again in 2 min, or switch models with /model.",
    );
    expect(
      describeChatError({
        kind: "rate_limited",
        retryAfterSeconds: null,
        message: "Rate limited",
      }).description,
    ).toContain("Try again in a minute");
  });

  test("points a context overflow at /compact and /new", () => {
    expect(
      describeChatError({ kind: "context_overflow", message: "too long" }),
    ).toEqual({
      title: "Conversation too long",
      description:
        "This conversation no longer fits the model's context window. Run /compact to summarize it, or start a new session with /new.",
    });
  });

  test("says how many credits are needed and how many are left", () => {
    expect(
      describeChatError({
        kind: "insufficient_credits",
        requiredCredits: 79,
        remainingCredits: 50,
        message: "Insufficient credits",
      }).description,
    ).toStartWith("This needs 79 credits available and you have 50.");
  });
});
