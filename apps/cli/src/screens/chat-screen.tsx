import { useRenderer, useTerminalDimensions } from "@opentui/react";
import {
  FRESH_CONTEXT_TOKENS,
  getCodingModel,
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
import { useAgents } from "../hooks/use-agents";
import { useBalanceNotice } from "../hooks/use-balance-notice";
import { useChatSession } from "../hooks/use-chat-session";
import { useOpenSubagent } from "../hooks/use-open-subagent";
import { usePromptCommand } from "../hooks/use-prompt-command";
import { useRecommendedPrompt } from "../hooks/use-recommended-prompt";
import { useSessionCommands } from "../hooks/use-session-commands";
import { toRoute } from "../lib/agent-choice";
import type { CommandRun } from "../lib/command-files";
import { useModelSelection } from "../lib/model-selection";
import { oneLine } from "../lib/one-line";
import type { PromptCommandInvocation } from "../lib/prompt-commands";
import { shouldContinueTurn } from "../lib/reply-cut-off";
import { noSandboxWarning } from "../lib/sandbox";
import { useTheme } from "../lib/theme";
import { pendingAgent, pendingCommand } from "../lib/tickets";
import { subagentLabel } from "../lib/tool-summary";
import { useTuiLayer } from "../lib/tui-layer-manager";
import type { TurnAgent } from "../lib/turn-agent";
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
  const agents = useAgents(
    { mode: routeState.mode, name: routeState.agent ?? null },
    modelId,
  );
  const agent = agents.selected;
  const { mode } = agent;
  const [diffsExpanded, setDiffsExpanded] = useState(false);
  // Whether a message was sent here: the session has had its warning.
  const [hasSent, setHasSent] = useState(false);
  const sentRoutePromptRef = useRef(false);
  /** What was typed for a message that couldn't be sent. */
  const [unsent, setUnsent] = useState<string | null>(null);
  const session = useChatSession({
    sessionId,
    mode,
    modelId,
    onNotSent: (typed) => {
      suggestions.cancel();
      setUnsent(typed);
    },
  });
  const {
    messages,
    status,
    hydrated,
    loadFailure,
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

  const runSessionCommand = useSessionCommands({
    sessionId,
    messages,
    choice: agents.choice,
  });
  const { openSubagent, pickSubagent } = useOpenSubagent({
    sessionId,
    messages,
    choice: agents.choice,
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
    const state: ChatLocationState = {
      prompt: "",
      ...toRoute(agents.choice),
    };
    navigate(`/sessions/${from}`, { state });
  }

  function submit(text: string, agent: TurnAgent, typed?: string) {
    suggestions.expect();
    setHasSent(true);
    session.submit(text, agent, typed);
  }

  async function runCommand(run: CommandRun) {
    // From the home screen, another agent can have been selected since.
    const agent = await agents.take({ text: run.typed, earlier: run.agent });
    if (agent === null) {
      return {
        isStopped: false,
        message:
          "The selected agent, or one that you named, can't be used for it.",
      };
    }
    suggestions.expect();
    setHasSent(true);
    const notSent = await session.runCommand({ ...run, agent });
    if (notSent !== null) {
      suggestions.cancel();
    }
    return notSent;
  }

  // The user can leave while they are asked about an agent's file.
  const isOpenRef = useRef(true);
  useEffect(() => {
    isOpenRef.current = true;
    return () => {
      isOpenRef.current = false;
    };
  }, []);

  // The prompt the session was opened with, unless it has history already.
  useEffect(() => {
    if (!hydrated || sentRoutePromptRef.current) {
      return;
    }
    sentRoutePromptRef.current = true;
    if (routeState.prompt !== "" && messages.length === 0) {
      void submitFromRoute(routeState.prompt);
    }
  });

  async function submitFromRoute(prompt: string) {
    const earlier = pendingAgent.take(routeState.agentTicket);
    const taken = agents.take({ text: prompt, earlier });
    // At once where it can be: until then the user can type here.
    const agent = taken instanceof Promise ? await taken : taken;
    const { typed = prompt } = routeState;
    if (agent === null) {
      setUnsent(typed);
    } else if (isOpenRef.current) {
      submit(prompt, agent, typed);
    }
  }

  function takeUnsent() {
    if (unsent !== null) {
      setUnsent(null);
    }
    return unsent;
  }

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
      case "/agents":
        return agents.openList();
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
    shouldCompact(latestMetadata, getCodingModel(agent.modelId));
  const lowBalance = useBalanceNotice({
    modelId: agent.modelId,
    contextTokens:
      latestMetadata === undefined
        ? FRESH_CONTEXT_TOKENS
        : latestMetadata.contextTokens,
    ready: hydrated && !isReadOnly && !isBusy && !compacting,
  });

  /** False if nothing was under way. */
  function stopWork(): boolean {
    if (session.skipChecks()) {
      return true;
    }
    if (isBusy) {
      suggestions.cancel();
      session.stopTurn();
      return true;
    }
    if (compacting) {
      session.cancelCompact();
      return true;
    }
    return false;
  }

  useTuiLayer({
    onKey: (key) => {
      if (
        loadFailure !== null &&
        !key.shift &&
        (key.name === "return" || key.name === "enter")
      ) {
        key.preventDefault();
        session.loadAgain();
        return true;
      }
      // Otherwise the prompt's: Esc closes its menus first, and only it knows
      // whether leaving would lose text.
      if (key.name === "escape" && isReadOnly) {
        if (!stopWork()) {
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
      agents.selectNext();
      return true;
    },
  });

  const contentWidth = Math.max(
    32,
    Math.min(MAX_CONTENT_WIDTH, width - HORIZONTAL_PADDING),
  );
  // Without a sandbox, every Session starts with a warning (ADR-0017).
  const notice =
    loadFailure !== null
      ? {
          text: `Could not load this session: ${loadFailure} Enter tries again, Esc goes back.`,
          wraps: true,
        }
      : lowBalance !== null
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
          agent={session.turnAgent ?? agent}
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
              {subagent === null
                ? "The subagent's session, to read only · esc back"
                : `The ${subagentLabel(subagent.agent)}'s session, to read only · esc back`}
            </text>
          </box>
        ) : (
          <PromptTextArea
            width={contentWidth}
            clearOnSubmit
            busy={isBusy || compacting || undo.undoing}
            hasFailed={session.hasFailed}
            onStop={stopWork}
            opening={
              hydrated ? null : loadFailure === null ? "opening…" : "not loaded"
            }
            takeTypedAhead={typedAhead.take}
            placeholder={suggestions.suggestion || "Send a message…"}
            agent={agent}
            takeAgent={agents.take}
            status={
              latestMetadata === undefined ? null : (
                <ContextMeter
                  metadata={latestMetadata}
                  modelId={agent.modelId}
                />
              )
            }
            takeUnsent={takeUnsent}
            takeCommand={() => pendingCommand.take(routeState.commandTicket)}
            onSubmitPrompt={submit}
            onRunCommand={runCommand}
            onPromptChange={suggestions.onPromptChange}
            onAcceptPlaceholder={
              suggestions.suggestion === "" ? undefined : suggestions.accept
            }
            onCommand={handleChatCommand}
            onLeave={goBack}
          />
        )}
      </ChatFooter>
    </box>
  );
}
