import type { TurnSummary } from "newcode-ai/client";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { SelectedAgent } from "../../hooks/use-agents";
import { messageLabels } from "../../lib/message-labels";
import { useTheme } from "../../lib/theme";
import { ChatMessage } from "./chat-message";

/**
 * The conversation, kept scrolled to its end as it grows. It fills what the
 * rest of the screen leaves.
 */
export function ChatTranscript({
  width,
  contentWidth,
  messages,
  agent,
  streaming,
  turnOpen,
  turns,
  diffsExpanded,
  busy,
  onSelectMessage,
}: {
  width: number;
  contentWidth: number;
  messages: readonly CodingAgentUIMessage[];
  /** What a message not labelled yet is labelled with. */
  /** Who a reply is from until it says so itself. */
  agent: Pick<SelectedAgent, "mode" | "name" | "modelId">;
  /** Whether the last message is still coming in. */
  streaming: boolean;
  turnOpen: boolean;
  /** For the mark under a message whose file changes are undone. */
  turns: readonly TurnSummary[];
  diffsExpanded: boolean;
  /** What is under way, if anything, said under the last message. */
  busy: string | null;
  /** A click on one of the user's messages; null if it does nothing. */
  onSelectMessage: ((messageId: string) => void) | null;
}) {
  const theme = useTheme();
  const scrollboxStyle = useMemo(
    () => ({
      rootOptions: { backgroundColor: theme.bg },
      wrapperOptions: { backgroundColor: theme.bg },
      viewportOptions: { backgroundColor: theme.bg },
      contentOptions: { backgroundColor: theme.bg },
      scrollbarOptions: {
        showArrows: false,
        trackOptions: {
          foregroundColor: theme.scrollTrackFg,
          backgroundColor: theme.bg,
        },
      },
    }),
    [theme],
  );
  const last = messages.at(-1);
  // The same function all the time, or every message is drawn again.
  const selectRef = useRef(onSelectMessage);
  useLayoutEffect(() => {
    selectRef.current = onSelectMessage;
  }, [onSelectMessage]);
  const select = useCallback(
    (messageId: string) => selectRef.current?.(messageId),
    [],
  );

  return (
    <box
      width={width}
      flexGrow={1}
      flexShrink={1}
      flexBasis={0}
      minHeight={1}
      overflow="hidden"
    >
      <scrollbox
        width={width}
        height="100%"
        stickyScroll
        stickyStart="bottom"
        style={scrollboxStyle}
      >
        <box
          width={width}
          flexDirection="row"
          justifyContent="center"
          paddingX={2}
          paddingTop={1}
          paddingBottom={1}
        >
          <box width={contentWidth} flexDirection="column" gap={2}>
            {messages.map((message, index) => (
              <ChatMessage
                key={message.id}
                message={message}
                width={contentWidth}
                {...messageLabels(messages, index, {
                  mode: agent.mode,
                  agent: agent.name,
                  modelId: agent.modelId,
                  turnOpen,
                })}
                streaming={streaming && message === last}
                turnOpen={turnOpen && message === last}
                undone={turns.some(
                  (turn) => turn.undone && turn.messageId === message.id,
                )}
                onSelect={
                  message.role === "user" && onSelectMessage !== null
                    ? select
                    : undefined
                }
                diffsExpanded={diffsExpanded}
              />
            ))}
            {busy === null ? null : (
              <box flexDirection="row" alignItems="center" gap={1} paddingX={2}>
                <text>
                  <span fg={theme.textMuted}>{busy}</span>
                </text>
              </box>
            )}
          </box>
        </box>
      </scrollbox>
    </box>
  );
}
