import { describe, expect, test } from "bun:test";
import { validateCodingAgentMessages } from "./client";
import { isEmptyMessage, withoutEmptyMessages } from "./messages";

const userMessage = {
  id: "user-1",
  role: "user",
  parts: [{ type: "text", text: "Write an essay" }],
};
// What an assistant turn cancelled before its first chunk leaves behind.
const cancelledAssistantMessage = {
  id: "assistant-1",
  role: "assistant",
  parts: [],
};
const followUpMessage = {
  id: "user-2",
  role: "user",
  parts: [{ type: "text", text: "Reply with PONG" }],
};

describe("isEmptyMessage", () => {
  test("is true for a message with no parts", () => {
    expect(isEmptyMessage(cancelledAssistantMessage)).toBe(true);
  });

  test("is false for a message with parts", () => {
    expect(isEmptyMessage(userMessage)).toBe(false);
  });

  test("is false for a malformed message, so validation still reports it", () => {
    expect(isEmptyMessage({ id: "x", role: "user" })).toBe(false);
    expect(isEmptyMessage("not a message")).toBe(false);
  });
});

describe("withoutEmptyMessages", () => {
  const history = [userMessage, cancelledAssistantMessage, followUpMessage];

  test("a history with a cancelled turn fails validation as-is", async () => {
    await expect(validateCodingAgentMessages(history)).rejects.toThrow(
      "at least one part",
    );
  });

  test("dropping the empty message makes the history valid again", async () => {
    const messages = await validateCodingAgentMessages(
      withoutEmptyMessages(history),
    );

    expect(messages.map((message) => message.id)).toEqual(["user-1", "user-2"]);
  });

  test("keeps every non-empty message in order", () => {
    expect(withoutEmptyMessages([userMessage, followUpMessage])).toEqual([
      userMessage,
      followUpMessage,
    ]);
  });
});
