import type { TodoItem } from "newcode-ai";
import type { ReactNode } from "react";
import { useTheme } from "../../lib/theme";
import { TodoPanel } from "./todo-panel";

/** A line in warning colours over the composer, cut or wrapped to two. */
export type ComposerNotice = { text: string; wraps: boolean };

/**
 * What sits under the conversation: the task list, a notice, the composer. It
 * takes the rows it needs, and the transcript gets the rest.
 */
export function ChatFooter({
  width,
  contentWidth,
  todos,
  notice,
  children,
}: {
  width: number;
  contentWidth: number;
  /** The task list, or null to show none. */
  todos: readonly TodoItem[] | null;
  notice: ComposerNotice | null;
  /** The composer. */
  children: ReactNode;
}) {
  const theme = useTheme();

  return (
    <>
      {todos === null ? null : (
        <box width={width} flexDirection="row" justifyContent="center">
          <TodoPanel todos={todos} width={contentWidth} />
        </box>
      )}

      <box
        height={notice?.wraps === true ? 2 : 1}
        flexShrink={0}
        flexDirection="row"
        justifyContent="center"
        backgroundColor={theme.bg}
      >
        {notice === null ? null : (
          <box width={contentWidth}>
            <text fg={theme.warn} wrapMode={notice.wraps ? "word" : "none"}>
              {notice.text}
            </text>
          </box>
        )}
      </box>

      <box
        width={width}
        flexDirection="row"
        justifyContent="center"
        paddingX={2}
        paddingY={1}
        backgroundColor={theme.bg}
        overflow="visible"
        flexShrink={0}
      >
        {children}
      </box>
    </>
  );
}
