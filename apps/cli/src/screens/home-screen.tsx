import { useTerminalDimensions } from "@opentui/react";
import {
  DEFAULT_MODE,
  FRESH_CONTEXT_TOKENS,
  getNextMode,
  type Mode,
} from "newcode-ai";
import { useCallback, useEffect, useState } from "react";
import { PromptTextArea } from "../components/prompt-text-area";

import { useBalanceNotice } from "../hooks/use-balance-notice";
import { usePromptCommand } from "../hooks/use-prompt-command";
import { useStartSession } from "../hooks/use-start-session";
import { type AuthSession, authConfigService } from "../lib/auth/auth-config";
import { getValidAuthSession } from "../lib/auth/oauth";
import { useModelSelection } from "../lib/model-selection";
import { useTheme } from "../lib/theme";
import { type TuiLayerKeyHandler, useTuiLayer } from "../lib/tui-layer-manager";
import { typedAhead } from "../lib/typed-ahead";

const MAX_CONTENT_WIDTH = 94;
const HORIZONTAL_PADDING = 4;
const AUTH_STATUS_POLL_MS = 5_000;

type AuthStatus =
  | { status: "checking" }
  | { status: "signed-out" }
  | { status: "signed-in"; session: AuthSession };

export function HomeScreen() {
  const theme = useTheme();
  const startSession = useStartSession();
  const handleCommand = usePromptCommand();
  const { modelId } = useModelSelection();
  const { width } = useTerminalDimensions();
  const [mode, setMode] = useState<Mode>(DEFAULT_MODE);
  const [pending, setPending] = useState(false);
  // A chat is opening without a message, so what is typed now is for it.
  const [openingEmpty, setOpeningEmpty] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    status: "checking",
  });

  useEffect(() => {
    let active = true;

    async function syncAuthStatus() {
      const result = await getValidAuthSession(authConfigService.getSession());

      if (!active) {
        return;
      }

      if (result.status === "authenticated") {
        authConfigService.setSession(result.session);
        setAuthStatus({ status: "signed-in", session: result.session });
        return;
      }

      setAuthStatus({ status: "signed-out" });
    }

    void syncAuthStatus();
    const interval = setInterval(() => {
      void syncAuthStatus();
    }, AUTH_STATUS_POLL_MS);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  const lowBalance = useBalanceNotice({
    modelId,
    contextTokens: FRESH_CONTEXT_TOKENS,
    ready: authStatus.status === "signed-in" && !pending,
  });

  useTuiLayer({
    onKey: useCallback(
      ((key) => {
        if (
          pending ||
          key.name !== "tab" ||
          key.shift ||
          key.ctrl ||
          key.meta ||
          key.option
        ) {
          return false;
        }

        setMode((currentMode) => getNextMode(currentMode));
        return true;
      }) satisfies TuiLayerKeyHandler,
      [pending],
    ),
  });

  const contentWidth = Math.max(
    32,
    Math.min(MAX_CONTENT_WIDTH, width - HORIZONTAL_PADDING),
  );

  const handleSubmitPrompt = async (prompt: string) => {
    setPending(true);
    setOpeningEmpty(prompt === "");
    typedAhead.keep("");
    // Once it opened one, this screen goes; until then it still takes text.
    if (!(await startSession({ prompt, mode }))) {
      typedAhead.keep("");
      setPending(false);
      setOpeningEmpty(false);
    }
  };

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
                authStatus.status === "signed-in"
                  ? theme.success
                  : theme.textMuted
              }
            >
              {getAuthStatusLabel(authStatus)}
            </span>
          </text>

          <PromptTextArea
            width={contentWidth}
            disabled={pending && !openingEmpty}
            opening={openingEmpty}
            onPromptChange={(text) => {
              if (openingEmpty) {
                typedAhead.keep(text);
              }
            }}
            placeholder="Press Enter to open chat…"
            mode={mode}
            modelId={modelId}
            onSubmitPrompt={(prompt) => {
              void handleSubmitPrompt(prompt);
            }}
            onSubmitEmpty={() => {
              // A session without a first prompt; the chat screen asks for it.
              void handleSubmitPrompt("");
            }}
            onCommand={handleCommand}
          />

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
      return "Signed out";
    case "signed-in":
      return `Signed in as ${authStatus.session.user?.email ?? authStatus.session.user?.name ?? "user"}`;
  }
}
