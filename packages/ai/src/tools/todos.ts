import type { UIMessage } from "ai";
import type { ToolRunner } from "./definition";
import {
  type TodoItem,
  type TodoWriteOutput,
  todoWriteInput,
  type toolSpecs,
} from "./specs";

/**
 * `todo_write` changes nothing but the list the user sees, which the CLI
 * reads from the calls themselves: the model gets counts back.
 */
export const todoWrite: ToolRunner<(typeof toolSpecs)["todo_write"]> =
  async function todoWrite(_workspaceRoot, { todos }) {
    return countTodos(todos);
  };

function countTodos(todos: readonly TodoItem[]): TodoWriteOutput {
  return {
    total: todos.length,
    done: todos.filter(({ status }) => status === "done").length,
    inProgress:
      todos.find(({ status }) => status === "in_progress")?.content ?? null,
  };
}

/**
 * The task list as it stands: the latest `todo_write` that ran, since each
 * replaces the whole list. Null if none has.
 */
export function latestTodos(messages: readonly UIMessage[]): TodoItem[] | null {
  for (const message of messages.toReversed()) {
    for (const part of message.parts.toReversed()) {
      if (part.type !== "tool-todo_write" || !("state" in part)) {
        continue;
      }
      if (part.state !== "output-available") {
        continue;
      }
      const input = todoWriteInput.safeParse(part.input);
      if (input.success) {
        return input.data.todos;
      }
    }
  }
  return null;
}
