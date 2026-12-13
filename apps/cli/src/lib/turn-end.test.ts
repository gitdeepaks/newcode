import { expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { NO_USAGE } from "newcode-ai";
import { turnEnd } from "./turn-end";

const base = { isAbort: false, isError: false, finishReason: "stop" } as const;
const said: Pick<UIMessage, "metadata" | "parts"> = {
  parts: [
    { type: "step-start" },
    {
      type: "tool-bash",
      toolCallId: "1",
      state: "output-available",
      input: {},
      output: {},
    },
    { type: "step-start" },
    { type: "text", text: "Done" },
  ],
};
// The result arrives a moment after the request ends.
const waiting = {
  parts: [
    { type: "step-start" },
    { type: "tool-bash", toolCallId: "1", state: "input-available", input: {} },
  ],
} satisfies Pick<UIMessage, "parts">;

test("a turn ends when the last step called no tool", () => {
  expect(turnEnd({ ...base, message: said })).toBe("model");
  expect(turnEnd({ ...base, message: waiting })).toBeNull();
});

test("a turn the user, an error or a limit ended isn't the model's", () => {
  expect(turnEnd({ ...base, message: waiting, isAbort: true })).toBe("stopped");
  expect(turnEnd({ ...base, message: waiting, isError: true })).toBe("error");
  expect(turnEnd({ ...base, message: said, finishReason: "interrupted" })).toBe(
    "error",
  );
  expect(
    turnEnd({ ...base, message: said, finishReason: "content-filter" }),
  ).toBe("cut-off");
  const metadata = {
    usage: NO_USAGE,
    contextTokens: 0,
    compactionId: null,
    cutOffBy: "balance",
  };
  expect(turnEnd({ ...base, message: { ...waiting, metadata } })).toBe(
    "cut-off",
  );
});
