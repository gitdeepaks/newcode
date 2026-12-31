import { useTerminalDimensions } from "@opentui/react";
import { DEFAULT_MODE, FRESH_CONTEXT_TOKENS } from "newcode-ai";
import { useCallback, useEffect, useRef, useState } from "react";
import { PromptTextArea } from "../components/prompt-text-area";

import { useAgents } from "../hooks/use-agents";
import { useBalanceNotice } from "../hooks/use-balance-notice";
import { usePromptCommand } from "../hooks/use-prompt-command";
import { useStartSession } from "../hooks/use-start-session";
import { toRoute } from "../lib/agent-choice";
import type { AuthResult } from "../lib/auth/auth";
import { auth } from "../lib/auth/user-auth";
import type { CommandRun } from "../lib/command-files";
import { configPath, configService } from "../lib/config";
import { useModelSelection } from "../lib/model-selection";
import { useTheme } from "../lib/theme";
import { pendingAgent, pendingCommand } from "../lib/tickets";
import { type TuiLayerKeyHandler, useTuiLayer } from "../lib/tui-layer-manager";
import { definitionOf, type TurnAgent } from "../lib/turn-agent";
import { typedAhead } from "../lib/typed-ahead";
import type { ChatLocationState } from "../routes/state";

const MAX_CONTENT_WIDTH = 94;
const HORIZONTAL_PADDING = 4;
const AUTH_STATUS_POLL_MS = 5_000;

type AuthStatus = { status: "checking" } | AuthResult;

export function HomeScreen() {
  const theme = useTheme();
  const startSession = useStartSession();
  const handleCommand = usePromptCommand();
  const { modelId } = useModelSelection();
  const { width } = useTerminalDimensions();
  const agents = useAgents({ mode: DEFAULT_MODE, name: null }, modelId);
  const { selectNext } = agents;
  // A chat is opening, so what is typed now is for it. The ref is for keys that
  // come before the next render.
  const [opening, setOpening] = useState(false);
  const isOpeningRef = useRef(false);
  // The message of each chat that couldn't be opened, for a prompt of its own.
  const [failed, setFailed] = useState({ count: 0, message: "" });
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    status: "checking",
  });

  const [isConfigReadable] = useState(() => configService.isReadable());

  useEffect(() => {
    let active = true;

    async function syncAuthStatus() {
      const result = await auth.current();
      if (active) {
        setAuthStatus(result);
      }
    }

    void syncAuthStatus();
    // At once for a change here; another window can sign in or out too.
    const unsubscribe = auth.subscribe(() => void syncAuthStatus());
    const interval = setInterval(() => {
      void syncAuthStatus();
    }, AUTH_STATUS_POLL_MS);

    return () => {
      active = false;
      unsubscribe();
      clearInterval(interval);
    };
  }, []);

  const lowBalance = useBalanceNotice({
    modelId: agents.selected.modelId,
    contextTokens: FRESH_CONTEXT_TOKENS,
    ready: authStatus.status === "authenticated" && !opening,
  });

  useTuiLayer({
    onKey: useCallback(
      ((key) => {
        if (
          opening ||
          key.name !== "tab" ||
          key.shift ||
          key.ctrl ||
          key.meta ||
          key.option
        ) {
          return false;
        }

        selectNext();
        return true;
      }) satisfies TuiLayerKeyHandler,
      [opening, selectNext],
    ),
  });

  const contentWidth = Math.max(
    32,
    Math.min(MAX_CONTENT_WIDTH, width - HORIZONTAL_PADDING),
  );

  const handleSubmitPrompt = async (
    prompt: string,
    agent: TurnAgent | null,
    typed = prompt,
    run?: CommandRun,
  ) => {
    // A second Enter can come before the render that turns it off.
    if (isOpeningRef.current) {
      return;
    }
    isOpeningRef.current = true;
    setOpening(true);
    typedAhead.keep("");
    // Once it opened one, this screen goes; until then it still takes text.
    const state: ChatLocationState = {
      prompt,
      ...(typed === prompt ? {} : { typed }),
      // Without a message there is no yes to a file yet, only a selection.
      ...toRoute(
        agent === null
          ? agents.choice
          : { mode: agent.mode, name: definitionOf(agent)?.name ?? null },
      ),
      ...(agent === null || run !== undefined
        ? {}
        : { agentTicket: pendingAgent.keep(agent) }),
      ...(run === undefined ? {} : { commandTicket: pendingCommand.keep(run) }),
    };
    if (!(await startSession(state))) {
      setOpening(false);
      setFailed(({ count }) => ({ count: count + 1, message: typed }));
    }
  };

  /** The message that couldn't be sent, and what was typed since. */
  function takeBack(): string {
    isOpeningRef.current = false;
    return [failed.message, typedAhead.take()]
      .filter((text) => text !== "")
      .join("\n");
  }

  return (
    <box flexDirection="column" flexGrow={1}>
      <box
        flexGrow={1}
        flexDirection="column"
        justifyContent="center"
        alignItems="center"
        paddingX={2}
      >
        <box
          flexDirection="column"
          alignItems="center"
          width={contentWidth}
          gap={2}
        >
          <box flexDirection="row" alignItems="flex-end" gap={1}>
            <ascii-font text="new" font="tiny" color={theme.logoMuted} />
            <ascii-font text="code" font="tiny" color={theme.text} />
          </box>

          <text>
            <span
              fg={
                authStatus.status === "authenticated"
                  ? theme.success
                  : theme.textMuted
              }
            >
              {getAuthStatusLabel(authStatus)}
            </span>
          </text>

          <PromptTextArea
            key={failed.count}
            width={contentWidth}
            clearOnSubmit
            opening={opening ? "opening…" : null}
            takeTypedAhead={takeBack}
            onPromptChange={(text) => {
              if (isOpeningRef.current) {
                typedAhead.keep(text);
              }
            }}
            placeholder="Press Enter to open chat…"
            agent={agents.selected}
            takeAgent={agents.take}
            onSubmitPrompt={(prompt, agent, typed) => {
              void handleSubmitPrompt(prompt, agent, typed);
            }}
            onRunCommand={async (run) => {
              await handleSubmitPrompt("", run.agent, run.typed, run);
              // The chat runs it, and says there what is wrong.
              return null;
            }}
            onSubmitEmpty={() => {
              // A session without a first prompt; the chat screen asks for it.
              void handleSubmitPrompt("", null);
            }}
            onCommand={(command) =>
              command.name === "/agents"
                ? agents.openList()
                : handleCommand(command)
            }
          />

          {isConfigReadable ? null : (
            <text fg={theme.warn} wrapMode="word">
              {`${configPath} isn't valid JSON, so none of your settings count. Correct it and start newcode again.`}
            </text>
          )}
          {lowBalance === null ? null : (
            <text fg={theme.warn}>{lowBalance}</text>
          )}
        </box>
      </box>
    </box>
  );
}

function getAuthStatusLabel(authStatus: AuthStatus) {
  switch (authStatus.status) {
    case "checking":
      return "Checking auth...";
    case "signed-out":
      return "Signed out · /login signs you in";
    case "unreachable":
      return "Can't reach the sign-in server…";
    case "authenticated":
      return `Signed in as ${authStatus.session.user?.email ?? authStatus.session.user?.name ?? "user"}`;
  }
}
