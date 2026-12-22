import { useRenderer, useTerminalDimensions } from "@opentui/react";
import {
  FRESH_CONTEXT_TOKENS,
  getCodingModel,
  getNextMode,
  type Mode,
  shouldCompact,
} from "newcode-ai";
import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router";
import { ChatTranscript } from "../components/chat/chat-transcript";
import { ContextMeter } from "../components/context-meter";
import { PromptTextArea } from "../components/prompt-text-area";
import { useBalanceNotice } from "../hooks/use-balance-notice";
import { useChatSession } from "../hooks/use-chat-session";
import { usePromptCommand } from "../hooks/use-prompt-command";
import { useRecommendedPrompt } from "../hooks/use-recommended-prompt";
import { useModelSelection } from "../lib/model-selection";
import type { PromptCommandInvocation } from "../lib/prompt-commands";
import { shouldContinueTurn } from "../lib/reply-cut-off";
import { noSandboxWarning } from "../lib/sandbox";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { chatLocationStateSchema } from "../routes/state";

const MAX_CONTENT_WIDTH = 120;
const HORIZONTAL_PADDING = 4;
const COMPOSER_HEIGHT = 6;
const COMPOSER_VERTICAL_PADDING = 1;
const CHAT_COMPOSER_GAP = 1;
const SANDBOX_WARNING_HEIGHT = 2;
const COMPOSER_SHELL_HEIGHT = COMPOSER_HEIGHT + COMPOSER_VERTICAL_PADDING * 2;

export function ChatScreen() {
  const { id: sessionId } = useParams<{ id: string }>();
  if (!sessionId) {
    return <Navigate to="/" replace />;
  }

  // A session of its own each time, so nothing carries over from the last.
  return <ChatSessionScreen key={sessionId} sessionId={sessionId} />;
}

function ChatSessionScreen({ sessionId }: { sessionId: string }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const renderer = useRenderer();
  const handleCommand = usePromptCommand(sessionId);
  const { modelId } = useModelSelection();
  const location = useLocation();
  const { width, height } = useTerminalDimensions();
  const routeState = chatLocationStateSchema.parse(location.state);
  const [mode, setMode] = useState<Mode>(routeState.mode);
  const [diffsExpanded, setDiffsExpanded] = useState(false);
  // Whether a message was sent here: the session has had its warning.
  const [hasSent, setHasSent] = useState(false);
  const sentRoutePromptRef = useRef(false);
  const session = useChatSession({ sessionId, mode, modelId });
  const { messages, status, hydrated, turnOpen, isBusy, compacting, undo } =
    session;
  const suggestions = useRecommendedPrompt({
    sessionId,
    messages,
    ready:
      hydrated &&
      status === "ready" &&
      !turnOpen &&
      !shouldContinueTurn({ messages }),
    mode,
    modelId,
  });

  function submit(text: string) {
    suggestions.expect();
    setHasSent(true);
    session.submit(text);
  }

  // The prompt the session was opened with, unless it has history already.
  useEffect(() => {
    if (!hydrated || sentRoutePromptRef.current) {
      return;
    }
    sentRoutePromptRef.current = true;
    if (routeState.prompt !== "" && messages.length === 0) {
      submit(routeState.prompt);
    }
  });

  function handleChatCommand(command: PromptCommandInvocation) {
    switch (command.name) {
      case "/budget":
        return void session.runBudgetCommand(command.args);
      case "/compact":
        return void session.compact();
      case "/undo":
        return void undo.undo();
      case "/redo":
        return void undo.redo();
      case "/diff":
        return void undo.showDiff();
      case "/revert":
        return undo.pickRevert(messages);
      default:
        return handleCommand(command);
    }
  }

  function selectMessage(messageId: string) {
    // A click that ends a selection of text is for copying.
    const selected = renderer.getSelection()?.getSelectedText() ?? "";
    if (selected !== "" || isBusy || compacting || undo.undoing) {
      return;
    }
    undo.openRevert(messages, messageId);
  }

  const latestMetadata = messages.findLast(
    (message) => message.metadata !== undefined,
  )?.metadata;
  const willCompact =
    latestMetadata !== undefined &&
    shouldCompact(latestMetadata, getCodingModel(modelId));
  const lowBalance = useBalanceNotice({
    modelId,
    contextTokens:
      latestMetadata === undefined
        ? FRESH_CONTEXT_TOKENS
        : latestMetadata.contextTokens,
    ready: hydrated && !isBusy && !compacting,
  });

  useTuiLayer({
    onKey: (key) => {
      if (key.name === "escape") {
        if (session.skipChecks()) {
          return true;
        }
        if (isBusy) {
          suggestions.cancel();
          session.stopTurn();
        } else if (compacting) {
          session.cancelCompact();
        } else {
          navigate("/");
        }
        return true;
      }
      if (key.ctrl && key.name === "o") {
        setDiffsExpanded((expanded) => !expanded);
        return true;
      }
      if (
        isBusy ||
        compacting ||
        key.name !== "tab" ||
        key.shift ||
        key.ctrl ||
        key.meta ||
        key.option
      ) {
        return false;
      }
      setMode(getNextMode);
      return true;
    },
  });

  const contentWidth = Math.max(
    32,
    Math.min(MAX_CONTENT_WIDTH, width - HORIZONTAL_PADDING),
  );
  // Without a sandbox, every Session starts with a warning (ADR-0017).
  const sandboxWarning = hasSent ? null : noSandboxWarning;
  const notice = lowBalance ?? sandboxWarning;
  const gapHeight =
    notice !== null && notice === sandboxWarning
      ? SANDBOX_WARNING_HEIGHT
      : CHAT_COMPOSER_GAP;
  const busy = undo.undoing
    ? "Undoing..."
    : session.runningCheck !== null
      ? `Checking: ${session.runningCheck}... (esc to skip)`
      : status === "submitted" || compacting
        ? compacting || willCompact
          ? "Summarizing older history..."
          : "Thinking..."
        : null;

  return (
    <box
      flexDirection="column"
      width={width}
      height={height}
      backgroundColor={theme.bg}
    >
      <ChatTranscript
        width={width}
        height={Math.max(1, height - COMPOSER_SHELL_HEIGHT - gapHeight)}
        contentWidth={contentWidth}
        messages={messages}
        mode={mode}
        modelId={modelId}
        streaming={status === "streaming"}
        turnOpen={turnOpen}
        turns={undo.turns}
        diffsExpanded={diffsExpanded}
        busy={busy}
        onSelectMessage={selectMessage}
      />

      <box
        height={gapHeight}
        flexShrink={0}
        flexDirection="row"
        justifyContent="center"
        backgroundColor={theme.bg}
      >
        {notice === null ? null : (
          <box width={contentWidth}>
            <text
              fg={theme.warn}
              wrapMode={notice === lowBalance ? "none" : "word"}
            >
              {notice}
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
        <PromptTextArea
          width={contentWidth}
          clearOnSubmit
          disabled={isBusy || compacting || undo.undoing || !hydrated}
          placeholder={suggestions.suggestion || "Send a message…"}
          mode={mode}
          modelId={modelId}
          status={
            latestMetadata === undefined ? null : (
              <ContextMeter metadata={latestMetadata} modelId={modelId} />
            )
          }
          onSubmitPrompt={submit}
          onPromptChange={suggestions.onPromptChange}
          onAcceptPlaceholder={
            suggestions.suggestion === "" ? undefined : suggestions.accept
          }
          onCommand={handleChatCommand}
        />
      </box>
    </box>
  );
}
