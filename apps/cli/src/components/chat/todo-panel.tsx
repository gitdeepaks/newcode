import type { UIMessage } from "ai";
import { latestTodos, type TodoItem } from "newcode-ai";
import { useTheme } from "../../lib/theme";

/** The most steps shown at once; the rest are counted. */
const MAX_ROWS = 6;

/**
 * The steps to show: all that fit, else a window from just before the first
 * step not done, so the one at work stays in view.
 */
export function visibleTodos(todos: readonly TodoItem[]) {
  const next = todos.findIndex(({ status }) => status !== "done");
  const from = Math.max(
    0,
    Math.min((next === -1 ? todos.length : next) - 1, todos.length - MAX_ROWS),
  );
  const shown = todos.slice(from, from + MAX_ROWS);
  return { shown, hidden: todos.length - shown.length };
}

/**
 * The task list to show: while there is work left on it, or the turn that
 * wrote it runs. Null when there is none to show.
 */
export function todosToShow(
  messages: readonly UIMessage[],
  turnOpen: boolean,
): TodoItem[] | null {
  const todos = latestTodos(messages);
  return todos !== null &&
    (turnOpen || todos.some(({ status }) => status !== "done"))
    ? todos
    : null;
}

/** Rows the panel takes: a gap above it, a heading and its steps. */
export function todoPanelHeight(todos: readonly TodoItem[] | null): number {
  return todos === null ? 0 : visibleTodos(todos).shown.length + 2;
}

/** The agent's task list, as its latest `todo_write` left it. */
export function TodoPanel({
  todos,
  width,
}: {
  todos: readonly TodoItem[];
  width: number;
}) {
  const theme = useTheme();
  const { shown, hidden } = visibleTodos(todos);
  const done = todos.filter(({ status }) => status === "done").length;

  return (
    <box
      width={width}
      height={todoPanelHeight(todos)}
      flexDirection="column"
      flexShrink={0}
      paddingTop={1}
      paddingX={2}
    >
      <text height={1} wrapMode="none">
        <strong>Tasks</strong>
        <span fg={theme.textMuted}>
          {`  ${done} of ${todos.length} done${hidden > 0 ? ` · ${hidden} more` : ""}`}
        </span>
      </text>
      {shown.map(({ content, status }, index) => (
        <text
          // biome-ignore lint/suspicious/noArrayIndexKey: steps can repeat, and the list is replaced whole
          key={index}
          height={1}
          // A long step is cut at the edge.
          wrapMode="none"
          fg={
            status === "done"
              ? theme.textMuted
              : status === "in_progress"
                ? theme.accent
                : theme.text
          }
        >
          {`${status === "done" ? "✓" : status === "in_progress" ? "▸" : "○"} ${content.replace(/\s+/g, " ")}`}
        </text>
      ))}
    </box>
  );
}
