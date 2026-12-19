import { useChat } from "@ai-sdk/react";
import { useRenderer, useTerminalDimensions } from "@opentui/react";
import { type ChatAddToolOutputFunction, DefaultChatTransport } from "ai";
import { formatDistanceToNow } from "date-fns";
import {
  type CodingModelId,
  codingModelIdSchema,
  DEFAULT_MODE,
  describeChatError,
  FRESH_CONTEXT_TOKENS,
  getCodingModel,
  getNextMode,
  type Mode,
  parseChatError,
  shouldCompact,
} from "newcode-ai";
import {
  createOnToolCall,
  discoverProjectContext,
  type TurnEnd,
  validateCodingAgentMessages,
} from "newcode-ai/client";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router";
import { ChatMessage } from "../components/chat/chat-message";
import { ContextMeter } from "../components/context-meter";
import { useDialog } from "../components/dialog";
import { PromptTextArea } from "../components/prompt-text-area";
import { RevertDialog } from "../components/revert-dialog";
import { SearchListDialog } from "../components/search-list-dialog";
import { toast } from "../components/toast";

import { useBalanceNotice } from "../hooks/use-balance-notice";
import { useCompactSession } from "../hooks/use-compact-session";
import { useFileReads } from "../hooks/use-file-reads";
import { usePermissions } from "../hooks/use-permissions";
import { usePromptCommand } from "../hooks/use-prompt-command";
import { useSessionBudget } from "../hooks/use-session-budget";
import { areChecksAllowed, useTurnChecks } from "../hooks/use-turn-checks";
import { useUndo } from "../hooks/use-undo";
import { client, getAuthHeaders } from "../lib/client";
import { configService } from "../lib/config";
import { useModelSelection } from "../lib/model-selection";
import type { PromptCommandInvocation } from "../lib/prompt-commands";
import { shouldContinueTurn } from "../lib/reply-cut-off";
import { runningTools } from "../lib/running-tools";
import { noSandboxWarning, sandbox } from "../lib/sandbox";
import { useTheme } from "../lib/theme";
import { backgroundCommands, diagnostics } from "../lib/tool-services";
import { type TuiLayerKeyHandler, useTuiLayer } from "../lib/tui-layer-manager";
import { turnEnd } from "../lib/turn-end";
import { workspaceRoot } from "../lib/workspace-root";
import { chatLocationStateSchema } from "../routes/state";

const MAX_CONTENT_WIDTH = 120;
const MAX_COMPOSER_WIDTH = 120;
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

  return <ChatSessionScreen sessionId={sessionId} />;
}

function ChatSessionScreen({ sessionId }: { sessionId: string }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const handleCommand = usePromptCommand(sessionId);
  const renderer = useRenderer();
  const { openDialog, closeDialog } = useDialog();
  const { modelId } = useModelSelection();
  const location = useLocation();
  const { width, height } = useTerminalDimensions();
  const routeState = chatLocationStateSchema.parse(location.state);
  const initialPromptRef = useRef<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [mode, setMode] = useState<Mode>(routeState.mode);
  const [messageModes, setMessageModes] = useState(
    () => new Map<string, Mode>(),
  );
  // Null: a model no longer in the registry, so its reply has no label.
  const [messageModels, setMessageModels] = useState(
    () => new Map<string, CodingModelId | null>(),
  );
  const [messageDurations, setMessageDurations] = useState(
    () => new Map<string, number>(),
  );
  const [recommendedPrompt, setRecommendedPrompt] = useState("");
  /** From the user's message until the checks after the last reply are done. */
  const [turnOpen, setTurnOpen] = useState(false);
  // The Session a message was sent in here: it has had its warning.
  const [sentIn, setSentIn] = useState<string | null>(null);
  const modeRef = useRef(mode);
  const modelIdRef = useRef(modelId);
  const pendingMessageModeRef = useRef<Mode | null>(null);
  const pendingMessageModelRef = useRef<CodingModelId | null>(null);
  const pendingMessageStartedAtRef = useRef<number | null>(null);
  const lastToastedErrorRef = useRef<Error | null>(null);
  const messagesRef = useRef<CodingAgentUIMessage[]>([]);
  const currentPromptRef = useRef("");
  const placeholderRequestIdRef = useRef(0);
  const awaitingRecommendedPromptRef = useRef(false);
  const suggestionBaselineMessageIdRef = useRef<string | null>(null);
  const lastSuggestedAssistantMessageIdRef = useRef<string | null>(null);
  const announcedCompactionIdRef = useRef<string | null>(null);

  modeRef.current = mode;
  modelIdRef.current = modelId;

  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId is a deliberate trigger; switching sessions resets the mode to the route's mode.
  useEffect(() => {
    setMode(routeState.mode);
  }, [routeState.mode, sessionId]);

  const transport = useMemo(() => {
    // Discovered once per session: the system prompt, and so the prompt
    // cache, stay the same across the session's requests.
    const projectContext = discoverProjectContext({
      workspaceRoot,
      readClaudeMd: configService.readsClaudeMd(),
    });
    const runsChecks = areChecksAllowed();
    return new DefaultChatTransport<CodingAgentUIMessage>({
      api: client.chat[":sessionId"].$url({ param: { sessionId } }).toString(),
      // `useChat` keeps one Chat instance for a stable id, so transport
      // changes alone do not replace the underlying transport. Resolve the
      // body lazily so each request sees the latest mode and model.
      body: async () => ({
        mode: modeRef.current,
        modelId: modelIdRef.current,
        projectContext: await projectContext,
        runsChecks,
      }),
      headers: getAuthHeaders,
    });
  }, [sessionId]);

  const {
    checkpoints,
    undoing,
    turns,
    refreshTurns,
    undo,
    redo,
    revert,
    showDiff,
  } = useUndo(sessionId);
  const { runningCheck, checkTurn, skipChecks, storeChecks } = useTurnChecks(
    sessionId,
    checkpoints,
  );

  const permissions = usePermissions(sessionId);
  const reads = useFileReads(sessionId);
  const [diffsExpanded, setDiffsExpanded] = useState(false);

  // `onToolCall` runs every time the agent calls a tool, but `addToolOutput`
  // is returned by the same `useChat` we're configuring — so we wire them
  // through a ref. The factory captures the ref's getter; the assignment
  // below keeps the ref pointed at the latest `addToolOutput`.
  const addToolOutputRef =
    useRef<ChatAddToolOutputFunction<CodingAgentUIMessage> | null>(null);
  const onToolCall = useMemo(
    () =>
      createOnToolCall<CodingAgentUIMessage>({
        workspaceRoot,
        mode,
        sandbox,
        reads,
        checkpoints,
        permissions,
        background: backgroundCommands,
        diagnostics,
        watchCall: runningTools.watch,
        getPassEnv: configService.getPassEnv,
        getAddToolOutput: () => {
          const fn = addToolOutputRef.current;
          if (!fn) throw new Error("addToolOutput not bound yet");
          return fn;
        },
      }),
    [mode, reads, checkpoints, permissions],
  );

  const loadRecommendedNextPrompt = useCallback(
    async (finishedMessages?: CodingAgentUIMessage[]) => {
      const requestId = placeholderRequestIdRef.current + 1;
      placeholderRequestIdRef.current = requestId;

      try {
        const res = await client.chat[":sessionId"].placeholder.$post({
          param: { sessionId },
          json: {
            messages: finishedMessages ?? messagesRef.current,
            mode: modeRef.current,
            modelId: modelIdRef.current,
          },
        });

        if (!res.ok || placeholderRequestIdRef.current !== requestId) {
          return;
        }

        const data = await res.json();
        const placeholder = data.placeholder.trim();
        if (!placeholder) {
          return;
        }

        if (currentPromptRef.current.trim().length > 0) {
          return;
        }

        setRecommendedPrompt(placeholder);
      } catch {
        // Suggestions are optional UX; chat completion should remain quiet.
      }
    },
    [sessionId],
  );

  const {
    messages,
    sendMessage,
    setMessages,
    status,
    error,
    addToolOutput,
    stop,
  } = useChat<CodingAgentUIMessage>({
    id: sessionId,
    transport,
    sendAutomaticallyWhen: shouldContinueTurn,
    onToolCall,
    onFinish: ({ message, messages, finishReason, isAbort, isError }) => {
      const end = turnEnd({ message, isAbort, isError, finishReason });
      if (end !== null) {
        void endTurn(message.id, messages, end);
      }
      if (finishReason === "content-filter") {
        toast.error("The model declined this request", {
          description:
            "The provider's safety filter stopped the reply. Rephrase your message, or switch models with /model.",
          duration: 9000,
        });
      }
      // A compaction the server made before this reply. One already in the
      // conversation came from /compact or from a reload, so it isn't news.
      const compactionId = message.metadata?.compactionId ?? null;
      if (
        compactionId === null ||
        compactionId === announcedCompactionIdRef.current ||
        messages.some(({ id }) => id === compactionId)
      ) {
        return;
      }
      announcedCompactionIdRef.current = compactionId;
      toast.info("Older history summarized", {
        description:
          "This session was close to the model's context budget. Your history is unchanged.",
        duration: 7000,
      });
    },
  });

  /** Checks what the turn changed. A failure sends the model on. */
  async function endTurn(
    replyId: string,
    messages: readonly CodingAgentUIMessage[],
    end: TurnEnd,
  ) {
    if (end === "stopped") {
      // The user can go on at once, also while a tool is still finishing.
      setTurnOpen(false);
    }
    try {
      const checks = await checkTurn(messages, end);
      if (checks !== null) {
        setMessages((current) =>
          current.map((message) =>
            message.id === replyId
              ? {
                  ...message,
                  parts: [
                    ...message.parts,
                    { type: "data-checks", data: checks },
                  ],
                }
              : message,
          ),
        );
        // After any other end, the server may still be storing the reply.
        const stored =
          end === "model" ? storeChecks(replyId, checks) : undefined;
        if (checks.sentBack) {
          // The server stores the reply again as it goes on.
          await stored;
          // With no message, this sends the conversation as it stands.
          void sendMessage();
          return;
        }
      }
    } catch (error) {
      toast.error("Could not check this turn's changes", {
        description: error instanceof Error ? error.message : String(error),
        duration: 9000,
      });
    }
    if (end !== "stopped") {
      setTurnOpen(false);
    }
  }

  // Once a Turn is over, its changes show in the marks and in /revert.
  useEffect(() => {
    if (!turnOpen) {
      void refreshTurns();
    }
  }, [turnOpen, refreshTurns]);

  addToolOutputRef.current = addToolOutput;
  messagesRef.current = messages;

  const { compacting, compact, cancelCompact } = useCompactSession({
    sessionId,
    onCompacted: (message) => setMessages((current) => [...current, message]),
  });

  const { runBudgetCommand, offerToRaiseBudget } = useSessionBudget(sessionId);

  function handleChatCommand(command: PromptCommandInvocation) {
    if (command.name === "/budget") {
      void runBudgetCommand(command.args);
      return;
    }
    if (command.name === "/compact") {
      void compact({ messages, mode, modelId });
      return;
    }
    if (command.name === "/undo") {
      void undo();
      return;
    }
    if (command.name === "/redo") {
      void redo();
      return;
    }
    if (command.name === "/diff") {
      void showDiff();
      return;
    }
    if (command.name === "/revert") {
      pickTurnToRevert();
      return;
    }
    handleCommand(command);
  }

  /** "Revert to here": what can be undone from one of the user's messages. */
  function openRevert(messageId: string) {
    const index = messages.findIndex(({ id }) => id === messageId);
    const message = messages[index];
    if (message === undefined) {
      return;
    }
    const fromHere = messages
      .slice(index)
      .filter(({ role }) => role === "user")
      .map(({ id }) => id);
    const undoable = turns.filter(
      (turn) =>
        !turn.undone &&
        turn.messageId !== null &&
        fromHere.includes(turn.messageId),
    );
    const own = turns.find((turn) => turn.messageId === messageId);
    if (undoable.length === 0 && own === undefined) {
      toast.info("Nothing to undo from here", {
        description:
          "No turn from this message on changed files that aren't undone already.",
      });
      return;
    }
    openDialog({
      title: "Revert to here",
      content: createElement(RevertDialog, {
        prompt: firstLine(message),
        turns: undoable.length,
        includesOwn: undoable.some((turn) => turn === own),
        files: new Set(undoable.flatMap((turn) => turn.files)).size,
        ownFiles: own === undefined ? 0 : own.files.length,
        onRevert: () => {
          closeDialog();
          void revert(fromHere);
        },
        onShowDiff: () => {
          closeDialog();
          void showDiff(messageId);
        },
      }),
    });
  }

  /** `/revert`: picks the message to go back to. */
  function pickTurnToRevert() {
    const options = turns
      .flatMap(({ messageId, prompt, files, startedAt, undone }) =>
        messageId === null || undone
          ? []
          : [
              {
                id: messageId,
                label: prompt === "" ? "(no text)" : prompt,
                description: `${files.length} ${files.length === 1 ? "file" : "files"}`,
                metadata: formatDistanceToNow(startedAt, { addSuffix: true }),
              },
            ],
      )
      .reverse();
    if (options.length === 0) {
      toast.info("Nothing to revert", {
        description:
          "No turn in this session changed files that aren't undone already.",
      });
      return;
    }
    openDialog({
      title: "Revert to a message",
      content: createElement(SearchListDialog, {
        title: "Revert to a message",
        options,
        placeholder: "Search your messages",
        onOptionSelect: ({ id }: { id: string }) => {
          closeDialog();
          openRevert(id);
        },
      }),
    });
  }

  function selectMessage(messageId: string) {
    // A click that ends a selection of text is for copying.
    const selected = renderer.getSelection()?.getSelectedText() ?? "";
    if (selected !== "" || isBusy || compacting || undoing) {
      return;
    }
    openRevert(messageId);
  }

  const submitPrompt = useCallback(
    (text: string) => {
      placeholderRequestIdRef.current += 1;
      setRecommendedPrompt("");
      currentPromptRef.current = "";
      awaitingRecommendedPromptRef.current = true;
      suggestionBaselineMessageIdRef.current =
        messagesRef.current.at(-1)?.id ?? null;
      pendingMessageModeRef.current = modeRef.current;
      pendingMessageModelRef.current = modelIdRef.current;
      pendingMessageStartedAtRef.current = Date.now();
      setTurnOpen(true);
      setSentIn(sessionId);
      // Named here, so its Turn can be found by it for "revert to here".
      const messageId = crypto.randomUUID();
      checkpoints.beginTurn(text, messageId);
      const parts: CodingAgentUIMessage["parts"] = [{ type: "text", text }];
      const undone = checkpoints.takeNote();
      if (undone !== null) {
        parts.unshift({ type: "data-undo", data: undone });
      }
      void sendMessage({ id: messageId, parts });
    },
    [sendMessage, checkpoints, sessionId],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId is a deliberate trigger; switching sessions clears suggestion state.
  useEffect(() => {
    placeholderRequestIdRef.current += 1;
    setRecommendedPrompt("");
    awaitingRecommendedPromptRef.current = false;
    suggestionBaselineMessageIdRef.current = null;
    lastSuggestedAssistantMessageIdRef.current = null;
  }, [sessionId]);

  useEffect(() => {
    let cancelled = false;
    setHydrated(false);

    async function hydrateMessages() {
      const res = await client.sessions[":id"].messages.$get({
        param: { id: sessionId },
      });
      if (cancelled) return;

      if (res.status === 404) {
        navigate("/", { replace: true });
        return;
      }
      if (!res.ok) {
        setHydrated(true);
        return;
      }

      const data = await res.json();
      if (cancelled) return;
      // Hono RPC widens the message union over JSON, so we narrow back to
      // `CodingAgentUIMessage[]` through the AI package's client helper.
      const messages = await validateCodingAgentMessages(
        data.messages.map((message) => message.payload),
      );
      if (cancelled) return;
      setMessages(messages);
      setMessageModes(
        new Map(
          messages.map((message, index) => [
            message.id,
            data.messages[index]?.mode ?? DEFAULT_MODE,
          ]),
        ),
      );
      setMessageModels(
        new Map(
          messages.map((message, index) => {
            const model = codingModelIdSchema.safeParse(
              data.messages[index]?.model,
            );
            return [message.id, model.success ? model.data : null];
          }),
        ),
      );
      setMessageDurations(getResponseDurations(data.messages, messages));
      lastSuggestedAssistantMessageIdRef.current =
        messages.findLast((message) => message.role === "assistant")?.id ??
        null;
      setHydrated(true);
    }

    void hydrateMessages();

    return () => {
      cancelled = true;
    };
  }, [sessionId, navigate, setMessages]);

  useEffect(() => {
    if (messages.every((message) => messageModes.has(message.id))) {
      return;
    }

    setMessageModes((currentModes) => {
      const nextModes = new Map(currentModes);
      for (const message of messages) {
        if (!nextModes.has(message.id)) {
          nextModes.set(
            message.id,
            pendingMessageModeRef.current ?? modeRef.current,
          );
        }
      }
      pendingMessageModeRef.current = null;
      return nextModes;
    });
  }, [messages, messageModes]);

  useEffect(() => {
    if (messages.every((message) => messageModels.has(message.id))) {
      return;
    }

    setMessageModels((currentModels) => {
      const nextModels = new Map(currentModels);
      for (const message of messages) {
        if (!nextModels.has(message.id)) {
          nextModels.set(
            message.id,
            pendingMessageModelRef.current ?? modelIdRef.current,
          );
        }
      }
      pendingMessageModelRef.current = null;
      return nextModels;
    });
  }, [messages, messageModels]);

  useEffect(() => {
    if (turnOpen) {
      return;
    }

    const lastMessage = messages.at(-1);
    const startedAt = pendingMessageStartedAtRef.current;
    if (lastMessage?.role !== "assistant" || startedAt === null) {
      return;
    }

    setMessageDurations((currentDurations) => {
      if (currentDurations.has(lastMessage.id)) {
        return currentDurations;
      }

      const nextDurations = new Map(currentDurations);
      nextDurations.set(lastMessage.id, Date.now() - startedAt);
      return nextDurations;
    });
    pendingMessageStartedAtRef.current = null;
  }, [messages, turnOpen]);

  useEffect(() => {
    if (
      !hydrated ||
      status !== "ready" ||
      turnOpen ||
      !awaitingRecommendedPromptRef.current ||
      shouldContinueTurn({ messages })
    ) {
      return;
    }

    const lastMessage = messages.at(-1);
    if (
      lastMessage?.role !== "assistant" ||
      lastMessage.id === suggestionBaselineMessageIdRef.current ||
      lastMessage.id === lastSuggestedAssistantMessageIdRef.current
    ) {
      return;
    }

    lastSuggestedAssistantMessageIdRef.current = lastMessage.id;
    awaitingRecommendedPromptRef.current = false;
    void loadRecommendedNextPrompt(messages);
  }, [hydrated, loadRecommendedNextPrompt, messages, status, turnOpen]);

  useEffect(() => {
    if (
      !hydrated ||
      !routeState.prompt ||
      initialPromptRef.current === routeState.prompt
    ) {
      return;
    }
    if (messages.length > 0) {
      // History exists — don't replay the navigation prompt.
      initialPromptRef.current = routeState.prompt;
      return;
    }

    initialPromptRef.current = routeState.prompt;
    submitPrompt(routeState.prompt);
  }, [hydrated, routeState.prompt, messages.length, submitPrompt]);

  const isReplying = status === "submitted" || status === "streaming";
  const isBusy = isReplying || turnOpen;
  const isStreaming = status === "streaming";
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

  useEffect(() => {
    if (!error || lastToastedErrorRef.current === error) {
      return;
    }

    lastToastedErrorRef.current = error;
    const chatError = parseChatError(error.message) ?? {
      kind: "unknown",
      message: error.message,
    };
    if (chatError.kind === "budget_exceeded") {
      // Only a fix round is sent without a new message from the user.
      const isFixRound = messagesRef.current.at(-1)?.role === "assistant";
      offerToRaiseBudget({ ...chatError, isFixRound }, () => {
        pendingMessageStartedAtRef.current = Date.now();
        setTurnOpen(true);
        // With no message, this sends the conversation as it stands: the
        // refused message is still its last.
        void sendMessage();
      });
      return;
    }

    const { title, description } = describeChatError(chatError);
    toast.error(title, { description, duration: 9000 });
  }, [error, offerToRaiseBudget, sendMessage]);

  useTuiLayer({
    onKey: useCallback(
      ((key) => {
        if (key.name === "escape") {
          if (skipChecks()) {
            return true;
          }
          if (isBusy) {
            if (!isReplying) {
              // A tool call never got its result.
              setTurnOpen(false);
            }
            placeholderRequestIdRef.current += 1;
            setRecommendedPrompt("");
            awaitingRecommendedPromptRef.current = false;
            suggestionBaselineMessageIdRef.current = null;
            // The tool first: the stream ends only after its result.
            runningTools.stop();
            void stop();
            return true;
          }
          if (compacting) {
            cancelCompact();
            return true;
          }

          navigate("/");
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

        setMode((currentMode) => getNextMode(currentMode));
        return true;
      }) satisfies TuiLayerKeyHandler,
      [
        isBusy,
        isReplying,
        skipChecks,
        compacting,
        cancelCompact,
        navigate,
        stop,
      ],
    ),
  });

  const contentWidth = Math.max(
    32,
    Math.min(MAX_CONTENT_WIDTH, width - HORIZONTAL_PADDING),
  );
  const composerWidth = Math.max(
    32,
    Math.min(MAX_COMPOSER_WIDTH, width - HORIZONTAL_PADDING),
  );
  // Without a sandbox, every Session starts with a warning (ADR-0017).
  const sandboxWarning = sentIn === sessionId ? null : noSandboxWarning;
  const notice = lowBalance ?? sandboxWarning;
  const gapHeight =
    notice !== null && notice === sandboxWarning
      ? SANDBOX_WARNING_HEIGHT
      : CHAT_COMPOSER_GAP;
  const chatViewportHeight = Math.max(
    1,
    height - COMPOSER_SHELL_HEIGHT - gapHeight,
  );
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

  return (
    <box
      flexDirection="column"
      width={width}
      height={height}
      backgroundColor={theme.bg}
    >
      <box
        width={width}
        height={chatViewportHeight}
        overflow="hidden"
        flexShrink={0}
      >
        <scrollbox
          width={width}
          height={chatViewportHeight}
          flexDirection="column"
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
              {messages.map((message) => (
                <ChatMessage
                  key={message.id}
                  message={message}
                  width={contentWidth}
                  mode={messageModes.get(message.id) ?? mode}
                  modelId={messageModels.get(message.id) ?? undefined}
                  durationMs={messageDurations.get(message.id)}
                  streaming={
                    isStreaming && message === messages[messages.length - 1]
                  }
                  turnOpen={
                    turnOpen && message === messages[messages.length - 1]
                  }
                  undone={turns.some(
                    (turn) => turn.undone && turn.messageId === message.id,
                  )}
                  onSelect={
                    message.role === "user"
                      ? () => selectMessage(message.id)
                      : undefined
                  }
                  diffsExpanded={diffsExpanded}
                />
              ))}

              {undoing ? <BusyIndicator label="Undoing..." /> : null}

              {runningCheck === null ? null : (
                <BusyIndicator
                  label={`Checking: ${runningCheck}... (esc to skip)`}
                />
              )}

              {status === "submitted" || compacting ? (
                <BusyIndicator
                  label={
                    compacting || willCompact
                      ? "Summarizing older history..."
                      : "Thinking..."
                  }
                />
              ) : null}
            </box>
          </box>
        </scrollbox>
      </box>

      <box
        height={gapHeight}
        flexShrink={0}
        flexDirection="row"
        justifyContent="center"
        backgroundColor={theme.bg}
      >
        {notice === null ? null : (
          <box width={composerWidth}>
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
          width={composerWidth}
          clearOnSubmit
          disabled={isBusy || compacting || undoing || !hydrated}
          placeholder={recommendedPrompt || "Send a message…"}
          mode={mode}
          modelId={modelId}
          status={
            latestMetadata === undefined ? null : (
              <ContextMeter metadata={latestMetadata} modelId={modelId} />
            )
          }
          onSubmitPrompt={(text) => {
            submitPrompt(text);
          }}
          onPromptChange={(prompt) => {
            currentPromptRef.current = prompt;
          }}
          onAcceptPlaceholder={
            recommendedPrompt
              ? (prompt) => {
                  currentPromptRef.current = prompt;
                  setRecommendedPrompt("");
                }
              : undefined
          }
          onCommand={handleChatCommand}
        />
      </box>
    </box>
  );
}

function getResponseDurations(
  records: { createdAt: string }[],
  messages: CodingAgentUIMessage[],
) {
  const durations = new Map<string, number>();
  let lastUserCreatedAt: number | null = null;

  for (const [index, message] of messages.entries()) {
    const createdAt = Date.parse(records[index]?.createdAt ?? "");
    if (!Number.isFinite(createdAt)) {
      continue;
    }

    if (message.role === "user") {
      lastUserCreatedAt = createdAt;
      continue;
    }

    if (message.role === "assistant" && lastUserCreatedAt !== null) {
      durations.set(message.id, createdAt - lastUserCreatedAt);
    }
  }

  return durations;
}

/** How the user's message starts, to name it. */
function firstLine(message: CodingAgentUIMessage): string {
  const text = message.parts.find((part) => part.type === "text");
  return text === undefined ? "" : (text.text.trim().split("\n")[0] ?? "");
}

function BusyIndicator({ label }: { label: string }) {
  const theme = useTheme();

  return (
    <box flexDirection="row" alignItems="center" gap={1} paddingX={2}>
      <text>
        <span fg={theme.textMuted}>{label}</span>
      </text>
    </box>
  );
}
