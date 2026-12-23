import { expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { latestTodos } from "./todos";

function todoCall(
  toolCallId: string,
  todos: unknown,
  state: "input-available" | "output-available" | "output-error",
): UIMessage["parts"][number] {
  return state === "output-error"
    ? {
        type: "tool-todo_write",
        toolCallId,
        state,
        input: { todos },
        errorText: "Invalid input",
      }
    : state === "output-available"
      ? {
          type: "tool-todo_write",
          toolCallId,
          state,
          input: { todos },
          output: {},
        }
      : { type: "tool-todo_write", toolCallId, state, input: { todos } };
}

function reply(...parts: UIMessage["parts"]): UIMessage {
  return { id: crypto.randomUUID(), role: "assistant", parts };
}

const PLAN = [
  { content: "Read", status: "done" },
  { content: "Change", status: "in_progress" },
] as const;

test("there is no list until todo_write has run", () => {
  expect(latestTodos([])).toBeNull();
  expect(latestTodos([reply(todoCall("a", PLAN, "input-available"))])).toBe(
    null,
  );
});

test("each call replaces the whole list, across replies", () => {
  const first = [{ content: "Read", status: "in_progress" }];

  expect(
    latestTodos([
      reply(todoCall("a", first, "output-available")),
      reply(
        { type: "text", text: "Next" },
        todoCall("b", PLAN, "output-available"),
      ),
    ]),
  ).toEqual([...PLAN]);
});

test("a call that failed or is still running leaves the last list", () => {
  expect(
    latestTodos([
      reply(
        todoCall("a", PLAN, "output-available"),
        todoCall("b", [], "output-error"),
        todoCall(
          "c",
          [{ content: "New", status: "pending" }],
          "input-available",
        ),
      ),
    ]),
  ).toEqual([...PLAN]);
});
