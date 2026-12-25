import { expect, test } from "bun:test";
import { NO_RESULT_RECORDED, withCallsAnswered } from "./unanswered-calls";

test("a call without a result gets one, and one cut off midway stays", () => {
  const cutOff = { type: "tool-write_file", state: "input-streaming" };
  const whole = { type: "tool-bash", state: "input-available", input: {} };

  expect(withCallsAnswered({ id: "r", parts: [cutOff, whole] })).toEqual({
    id: "r",
    parts: [
      cutOff,
      { ...whole, state: "output-error", errorText: NO_RESULT_RECORDED },
    ],
  });
});

test("a task call cut off midway goes: v0.6.0 can't open a session with one", () => {
  const text = { type: "text", text: "Looking" };

  expect(
    withCallsAnswered({
      parts: [text, { type: "tool-task", state: "input-streaming" }],
    }),
  ).toEqual({ parts: [text] });
});
