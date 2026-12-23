import type { TodoItem } from "newcode-ai";
import type { ReactNode } from "react";
import { useTheme } from "../../lib/theme";
import { TodoPanel, todoPanelHeight } from "./todo-panel";

const COMPOSER_HEIGHT = 6;
const COMPOSER_VERTICAL_PADDING = 1;
const COMPOSER_SHELL_HEIGHT = COMPOSER_HEIGHT + COMPOSER_VERTICAL_PADDING * 2;

/** A line in warning colours over the composer, cut or wrapped to two. */
export type ComposerNotice = { text: string; wraps: boolean };

type FooterContent = {
  /** The task list, or null to show none. */
  todos: readonly TodoItem[] | null;
  notice: ComposerNotice | null;
};

/** Rows the footer takes, which the transcript above it doesn't get. */
export function chatFooterHeight({ todos, notice }: FooterContent): number {
  return (
    todoPanelHeight(todos) +
    (notice?.wraps === true ? 2 : 1) +
    COMPOSER_SHELL_HEIGHT
  );
}

/** What sits under the conversation: the task list, a notice, the composer. */
export function ChatFooter({
  width,
  contentWidth,
  todos,
  notice,
  children,
}: FooterContent & {
  width: number;
  contentWidth: number;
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
        height={COMPOSER_SHELL_HEIGHT}
        flexDirection="row"
        justifyContent="center"
        paddingX={2}
        paddingY={COMPOSER_VERTICAL_PADDING}
        backgroundColor={theme.bg}
        overflow="visible"
        flexShrink={0}
      >
        {children}
      </box>
    </>
  );
}
