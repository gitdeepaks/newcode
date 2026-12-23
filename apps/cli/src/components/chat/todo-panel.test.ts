import { expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { todosToShow, visibleTodos } from "./todo-panel";

function wrote(
  ...todos: { content: string; status: "pending" | "in_progress" | "done" }[]
): UIMessage[] {
  return [
    {
      id: "reply",
      role: "assistant",
      parts: [
        {
          type: "tool-todo_write",
          toolCallId: "call_1",
          state: "output-available",
          input: { todos },
          output: {},
        },
      ],
    },
  ];
}

test("the list shows while work is left on it, or its turn runs", () => {
  const unfinished = wrote(
    { content: "Read", status: "done" },
    { content: "Change", status: "pending" },
  );
  const finished = wrote({ content: "Read", status: "done" });

  expect(todosToShow(unfinished, false)).toHaveLength(2);
  expect(todosToShow(finished, true)).toHaveLength(1);
  expect(todosToShow(finished, false)).toBeNull();
  expect(todosToShow([], true)).toBeNull();
});

test("a long list shows from just before the step at work", () => {
  const todos = Array.from({ length: 10 }, (_, index) => ({
    content: `Step ${index + 1}`,
    status: index < 5 ? ("done" as const) : ("pending" as const),
  }));

  const { shown, hidden } = visibleTodos(todos);

  expect(shown.map(({ content }) => content)).toEqual([
    "Step 5",
    "Step 6",
    "Step 7",
    "Step 8",
    "Step 9",
    "Step 10",
  ]);
  expect(hidden).toBe(4);
  expect(visibleTodos(todos.slice(0, 3)).hidden).toBe(0);
});
