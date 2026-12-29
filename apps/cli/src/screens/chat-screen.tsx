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
import { ChatFooter, chatFooterHeight } from "../components/chat/chat-footer";
import { ChatTranscript } from "../components/chat/chat-transcript";
import { OpenSubagentContext } from "../components/chat/subagent-card";
import { todosToShow } from "../components/chat/todo-panel";
import { ContextMeter } from "../components/context-meter";
import { PromptTextArea } from "../components/prompt-text-area";
import { useBalanceNotice } from "../hooks/use-balance-notice";
import { useChatSession } from "../hooks/use-chat-session";
import { useOpenSubagent } from "../hooks/use-open-subagent";
import { usePromptCommand } from "../hooks/use-prompt-command";
import { useRecommendedPrompt } from "../hooks/use-recommended-prompt";
import { useSessionCommands } from "../hooks/use-session-commands";
import type { CommandRun } from "../lib/command-files";
import { useModelSelection } from "../lib/model-selection";
import { oneLine } from "../lib/one-line";
import { pendingCommand } from "../lib/pending-command";
import type { PromptCommandInvocation } from "../lib/prompt-commands";
import { shouldContinueTurn } from "../lib/reply-cut-off";
import { noSandboxWarning } from "../lib/sandbox";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { typedAhead } from "../lib/typed-ahead";
import {
  type ChatLocationState,
  chatLocationStateSchema,
} from "../routes/state";

const MAX_CONTENT_WIDTH = 120;
const HORIZONTAL_PADDING = 4;
const SHOWN_COMMAND_CHARS = 60;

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
  const {
    messages,
    status,
    hydrated,
    subagent,
    turnOpen,
    isBusy,
    compacting,
    undo,
  } = session;
  // Also if its messages couldn't be loaded, and so it doesn't say.
  const isReadOnly = subagent !== null || routeState.openedFrom !== undefined;
  const suggestions = useRecommendedPrompt({
    sessionId,
    messages,
    ready:
      hydrated &&
      !isReadOnly &&
      status === "ready" &&
      !turnOpen &&
      !shouldContinueTurn({ messages }),
    mode,
    modelId,
  });

  const runSessionCommand = useSessionCommands({ sessionId, messages, mode });
  const { openSubagent, pickSubagent } = useOpenSubagent({
    sessionId,
    messages,
    mode,
    isBusy: isBusy || compacting || undo.undoing,
  });

  /** From a subagent's session, back to where it was opened. */
  function goBack() {
    // A fork's cards open the original's subagents, so it may not be the
    // parent.
    const from = routeState.openedFrom ?? subagent?.parentId;
    if (from === undefined) {
      navigate("/");
      return;
    }
    const state: ChatLocationState = { prompt: "", mode };
    navigate(`/sessions/${from}`, { state });
  }

  function submit(text: string) {
    suggestions.expect();
    setHasSent(true);
    session.submit(text);
  }

  async function runCommand(run: CommandRun) {
    suggestions.expect();
    setHasSent(true);
    const notSent = await session.runCommand(run);
    if (notSent !== null) {
      suggestions.cancel();
    }
    return notSent;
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
      case "/subagents":
        return pickSubagent();
      default:
        return runSessionCommand(command) || handleCommand(command);
    }
  }

  /** A click that ends a selection of text is for copying. */
  function isSelectingText(): boolean {
    return (renderer.getSelection()?.getSelectedText() ?? "") !== "";
  }

  function selectMessage(messageId: string) {
    if (isSelectingText() || isBusy || compacting || undo.undoing) {
      return;
    }
    undo.openRevert(messages, messageId);
  }

  function openFromCard(childId: string) {
    if (!isSelectingText()) {
      void openSubagent(childId);
    }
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
    ready: hydrated && !isReadOnly && !isBusy && !compacting,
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
          goBack();
        }
        return true;
      }
      if (key.ctrl && key.name === "o") {
        setDiffsExpanded((expanded) => !expanded);
        return true;
      }
      if (
        isReadOnly ||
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
  const notice =
    lowBalance !== null
      ? { text: lowBalance, wraps: false }
      : !hasSent && noSandboxWarning !== null
        ? { text: noSandboxWarning, wraps: true }
        : null;
  const shownTodos = todosToShow(messages, turnOpen);
  const busy = undo.undoing
    ? "Undoing..."
    : session.runningCheck !== null
      ? `Checking: ${session.runningCheck}... (esc to skip)`
      : session.runningCommand !== null
        ? `Running: ${oneLine(session.runningCommand, SHOWN_COMMAND_CHARS)}... (esc to stop)`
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
      <OpenSubagentContext value={openFromCard}>
        <ChatTranscript
          width={width}
          height={Math.max(
            1,
            height - chatFooterHeight({ todos: shownTodos, notice }),
          )}
          contentWidth={contentWidth}
          messages={messages}
          mode={mode}
          modelId={modelId}
          streaming={status === "streaming"}
          turnOpen={turnOpen}
          turns={undo.turns}
          diffsExpanded={diffsExpanded}
          busy={busy}
          onSelectMessage={isReadOnly ? null : selectMessage}
        />
      </OpenSubagentContext>
      <ChatFooter
        width={width}
        contentWidth={contentWidth}
        todos={shownTodos}
        notice={notice}
      >
        {isReadOnly ? (
          <box width={contentWidth} paddingX={2}>
            <text fg={theme.textMuted}>
              {`The ${subagent === null ? "" : `${subagent.agent} `}subagent's session, to read only · esc back`}
            </text>
          </box>
        ) : (
          <PromptTextArea
            width={contentWidth}
            clearOnSubmit
            disabled={isBusy || compacting || undo.undoing}
            opening={!hydrated}
            takeTypedAhead={typedAhead.take}
            placeholder={suggestions.suggestion || "Send a message…"}
            mode={mode}
            modelId={modelId}
            status={
              latestMetadata === undefined ? null : (
                <ContextMeter metadata={latestMetadata} modelId={modelId} />
              )
            }
            takeCommand={() => pendingCommand.take(routeState.commandTicket)}
            onSubmitPrompt={submit}
            onRunCommand={runCommand}
            onPromptChange={suggestions.onPromptChange}
            onAcceptPlaceholder={
              suggestions.suggestion === "" ? undefined : suggestions.accept
            }
            onCommand={handleChatCommand}
          />
        )}
      </ChatFooter>
    </box>
  );
}
