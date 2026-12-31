import { useChat } from "@ai-sdk/react";
import {
  type ChatAddToolOutputFunction,
  DefaultChatTransport,
  isToolUIPart,
} from "ai";
import { BEHIND_HEADER, type CodingModelId, type Mode } from "newcode-ai";
import {
  createCallSchedule,
  createGuardedRunTool,
  createOnToolCall,
  createRepeatedCalls,
  discoverProjectContext,
  type TurnEnd,
  withLimits,
} from "newcode-ai/client";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "../components/toast";
import { fetchAsAgent } from "../lib/agent-reply";
import { client, getAuthHeaders } from "../lib/client";
import type { CommandRun, NotSent } from "../lib/command-files";
import { configService } from "../lib/config";
import {
  type ChatFailure,
  describeChatFailure,
  toChatFailure,
} from "../lib/failure";
import { keepAwake } from "../lib/keep-awake";
import { shouldContinueTurn } from "../lib/reply-cut-off";
import { runningTools } from "../lib/running-tools";
import { sandbox } from "../lib/sandbox";
import { sessionFolders } from "../lib/session-folders";
import { loadHistory, type SubagentOf } from "../lib/session-history";
import { nameSession } from "../lib/sessions";
import { subagentRuns } from "../lib/subagent-runs";
import { backgroundCommands, diagnostics } from "../lib/tool-services";
import {
  agentForRequest,
  definitionOf,
  hasBash,
  listedSubagents,
  modelOf,
  type TurnAgent,
} from "../lib/turn-agent";
import { turnEnd } from "../lib/turn-end";
import { workspaceRoot } from "../lib/workspace-root";
import { useAskUser } from "./use-ask-user";
import { useCompactSession } from "./use-compact-session";
import { useFileReads } from "./use-file-reads";
import { usePermissions } from "./use-permissions";
import { useSessionBudget } from "./use-session-budget";
import { useSubagents } from "./use-subagents";
import { areChecksAllowed, useTurnChecks } from "./use-turn-checks";
import { useUndo } from "./use-undo";

/** One Turn: `agent` is who works on it, also if its file changes meanwhile. */
type Turn = {
  id: string;
  isClosed: boolean;
  agent: TurnAgent;
  /** What the user typed for it: a command, or the message itself. */
  typed: string;
};

/**
 * One chat session: its history, loaded from the server, the agent's turns
 * with their tool calls and checks, and what can be done to them (stop,
 * `/compact`, `/undo`, `/budget`). Every request of a Turn is for the agent
 * that it was opened with, and on the `modelId` of the moment.
 */
export function useChatSession({
  sessionId,
  mode,
  modelId,
  onNotSent,
}: {
  sessionId: string;
  /** What `/compact` stores its summary under. */
  mode: Mode;
  /** The user's. An agent's file can name another: see `agentModel`. */
  modelId: CodingModelId;
  /** A message couldn't be sent and left the chat: `typed` is what it was. */
  onNotSent: (typed: string) => void;
}) {
  const navigate = useNavigate();
  const [history, setHistory] = useState<
    | { status: "loading" }
    | { status: "loaded" }
    | { status: "failed"; reason: string }
  >({ status: "loading" });
  /** Counts up to load the history again. */
  const [attempt, setAttempt] = useState(0);
  /** Set if this is a subagent's session, which is only to read. */
  const [subagent, setSubagent] = useState<SubagentOf | null>(null);
  /** From the user's message until the checks after the last reply are done. */
  const [turnOpen, setTurnOpen] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const modelIdRef = useRef(modelId);
  modelIdRef.current = modelId;
  /** Why the last request failed. */
  const failureRef = useRef<ChatFailure | null>(null);
  /** Whether the user knows that messages of another window are missing. */
  const toldBehindRef = useRef(false);
  const announcedCompactionIdRef = useRef<string | null>(null);
  const messagesRef = useRef<CodingAgentUIMessage[]>([]);
  const namedRef = useRef(false);

  /** What a slash command runs now, before its message is sent. */
  const [runningCommand, setRunningCommand] = useState<string | null>(null);
  const isRunningCommandRef = useRef(false);

  // The turn under way. Once it is closed, nothing goes on by itself: the AI
  // SDK would take a subagent's late result for the end of the step.
  const turnRef = useRef<Turn>({
    id: "",
    isClosed: true,
    agent: { mode, trusted: null, subagents: [] },
    typed: "",
  });

  // Discovered once per session: the system prompt, and so the prompt cache,
  // stay the same across the session's requests.
  const [projectContext] = useState(() =>
    discoverProjectContext({
      workspaceRoot,
      readClaudeMd: configService.readsClaudeMd(),
    }),
  );
  const reads = useFileReads(sessionId);
  const transport = useMemo(() => {
    const runsChecks = areChecksAllowed();
    return new DefaultChatTransport<CodingAgentUIMessage>({
      api: client.chat[":sessionId"].$url({ param: { sessionId } }).toString(),
      // `useChat` keeps one Chat instance for a stable id, so transport
      // changes alone do not replace the underlying transport. Resolve the
      // body lazily so each request sees the Turn's agent.
      body: async () => {
        reads.startRequest();
        const { agent } = turnRef.current;
        const { mode, trusted } = agent;
        return {
          mode,
          modelId: modelIdRef.current,
          ...(trusted === null ? {} : { agent: agentForRequest(trusted) }),
          projectContext: await projectContext,
          runsChecks,
          runsSubagents: true,
          subagents: listedSubagents(agent),
        };
      },
      headers: getAuthHeaders,
      fetch: Object.assign(
        (...request: Parameters<typeof fetch>) =>
          fetchAsAgent(
            definitionOf(turnRef.current.agent)?.name ?? null,
            async () => {
              const response = await fetch(...request);
              if (
                response.headers.get(BEHIND_HEADER) !== null &&
                !toldBehindRef.current
              ) {
                toldBehindRef.current = true;
                toastBehind();
              }
              return response;
            },
          ),
        { preconnect: fetch.preconnect },
      ),
    });
  }, [sessionId, projectContext, reads]);

  const undo = useUndo(sessionId);
  const { checkpoints, refreshTurns } = undo;
  const { runningCheck, checkTurn, skipChecks, storeChecks } = useTurnChecks(
    sessionId,
    checkpoints,
  );
  // For the whole Session, as `schedule` below.
  const repeatedCalls = useMemo(
    () => createRepeatedCalls({ workspaceRoot, checkpoints }),
    [checkpoints],
  );
  const permissions = usePermissions(sessionId);
  const askUser = useAskUser();
  // One for the Session: `onToolCall` is made again for each call.
  const [schedule] = useState(() => createCallSchedule());
  const runTask = useSubagents({
    sessionId,
    getParent: () => {
      const { id, agent } = turnRef.current;
      return {
        mode: agent.mode,
        modelId: modelOf(agent, modelIdRef.current),
        agent: definitionOf(agent),
        subagents: agent.subagents.map(agentForRequest),
        turnId: id,
        projectContext,
      };
    },
    checkpoints,
    permissions,
  });

  // `onToolCall` runs every time the agent calls a tool, but `addToolOutput`
  // is returned by the same `useChat` we're configuring — so we wire them
  // through a ref. The factory captures the ref's getter; the assignment
  // below keeps the ref pointed at the latest `addToolOutput`.
  const addToolOutputRef =
    useRef<ChatAddToolOutputFunction<CodingAgentUIMessage> | null>(null);
  const toolOptions = useMemo(
    () => ({
      workspaceRoot,
      sandbox,
      reads,
      checkpoints,
      background: backgroundCommands,
      diagnostics,
      askUser,
      runTask,
      getPassEnv: configService.getPassEnv,
    }),
    [reads, checkpoints, askUser, runTask],
  );
  /** What decides what an agent may do. An Agent File can only narrow it. */
  function limitsOf(agent: TurnAgent) {
    const definition = definitionOf(agent);
    return definition === null
      ? { mode: agent.mode, permissions }
      : {
          mode: agent.mode,
          tools: definition.tools,
          permissions: withLimits(
            permissions,
            definition.limits,
            workspaceRoot,
          ),
        };
  }
  /** Made for each call, so that it always has the Turn's agent. */
  const onToolCall: ReturnType<
    typeof createOnToolCall<CodingAgentUIMessage>
  > = (call) =>
    createOnToolCall<CodingAgentUIMessage>({
      ...toolOptions,
      ...limitsOf(turnRef.current.agent),
      repeatedCalls,
      schedule,
      watchCall: runningTools.watch,
      getAddToolOutput: () => {
        const fn = addToolOutputRef.current;
        if (!fn) throw new Error("addToolOutput not bound yet");
        return fn;
      },
    })(call);

  const { messages, sendMessage, setMessages, status, addToolOutput, stop } =
    useChat<CodingAgentUIMessage>({
      id: sessionId,
      transport,
      sendAutomaticallyWhen: ({ messages }) =>
        !turnRef.current.isClosed && shouldContinueTurn({ messages }),
      onToolCall,
      onError: (error) => {
        failureRef.current = toChatFailure(error);
      },
      onFinish: ({ message, messages, finishReason, isAbort, isError }) => {
        const unsent = isError ? messages.at(-1) : undefined;
        if (unsent?.role === "user") {
          handleNotSent(unsent, messages.slice(0, -1));
          return;
        }
        if (isError) {
          setHasFailed(true);
          handleFailedRequest();
        }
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
  addToolOutputRef.current = addToolOutput;
  messagesRef.current = messages;

  /** Ends what still runs for the turn, and lets nothing go on from it. */
  function closeTurn() {
    turnRef.current.isClosed = true;
    runningTools.stop();
  }

  /**
   * The server or the model refused the user's message before any reply. It
   * leaves the chat, so that no later request carries it, and what the user
   * typed goes back to them.
   */
  function handleNotSent(
    message: CodingAgentUIMessage,
    before: CodingAgentUIMessage[],
  ) {
    const turn = turnRef.current;
    setMessages(before);

    function giveBack() {
      if (turnRef.current === turn) {
        const last = before.findLast(({ role }) => role === "user");
        checkpoints.markUnsent(last?.id ?? null);
        closeTurn();
        setTurnOpen(false);
      }
      onNotSent(turn.typed);
    }

    const failure = failureRef.current;
    if (failure?.kind !== "budget_exceeded") {
      giveBack();
      showFailure({ isReply: false });
      return;
    }
    // Its Turn stays open until the user has answered.
    offerToRaiseBudget(
      { ...failure, isFixRound: false },
      {
        onRaised: () => {
          if (turn.isClosed) {
            // Esc, while the budget was being raised.
            giveBack();
          } else {
            void sendMessage({ id: message.id, parts: message.parts });
          }
        },
        onKept: giveBack,
      },
    );
  }

  /** A request in the middle of a Turn, after a reply. */
  function handleFailedRequest() {
    const failure = failureRef.current;
    if (failure?.kind !== "budget_exceeded") {
      showFailure({ isReply: true });
      return;
    }
    // Only a fix round is sent without a new message from the user.
    offerToRaiseBudget(
      { ...failure, isFixRound: true },
      {
        onRaised: () => {
          setTurnOpen(true);
          turnRef.current.isClosed = false;
          // With no message, this sends the conversation as it stands.
          void sendMessage();
        },
        onKept: () => {},
      },
    );
  }

  function showFailure(options: { isReply: boolean }) {
    if (failureRef.current !== null) {
      const { title, description } = describeChatFailure(
        failureRef.current,
        options,
      );
      toast.error(title, { description, duration: 9000 });
    }
  }

  /** Checks what the turn changed. A failure sends the model on. */
  async function endTurn(
    replyId: string,
    messages: readonly CodingAgentUIMessage[],
    end: TurnEnd,
  ) {
    const turn = turnRef.current;
    if (end !== "model") {
      // Subagents outlive the reply that started them.
      closeTurn();
    }
    if (end === "stopped") {
      // The user can go on at once, also while a tool is still finishing.
      setTurnOpen(false);
    }
    // After the first turn, the cheap model names the session.
    if (
      !namedRef.current &&
      messages.filter(({ role }) => role === "user").length === 1
    ) {
      namedRef.current = true;
      void nameSession(sessionId);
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
          if (turn.isClosed) {
            // Esc, after the checks were done.
            return;
          }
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
    // The user may have stopped this one and begun the next.
    if (end !== "stopped" && turnRef.current === turn) {
      setTurnOpen(false);
    }
  }

  // Once a Turn is over, its changes show in the marks and in /revert.
  useEffect(() => {
    if (!turnOpen) {
      void refreshTurns();
    }
  }, [turnOpen, refreshTurns]);

  const { compacting, compact, cancelCompact } = useCompactSession({
    sessionId,
    onCompacted: (message) => setMessages((current) => [...current, message]),
  });
  const { runBudgetCommand, offerToRaiseBudget } = useSessionBudget(sessionId);

  // Nothing may be sent before the history is there: the next request would
  // have only the new message, and the model would know nothing of the rest.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each attempt loads it again
  useEffect(() => {
    let cancelled = false;
    setHistory({ status: "loading" });

    async function hydrateMessages() {
      const loaded = await loadHistory(sessionId);
      if (cancelled) return;

      if (!loaded.ok) {
        setHistory({ status: "failed", reason: loaded.reason });
        return;
      }
      if (loaded.value === "gone") {
        navigate("/", { replace: true });
        return;
      }
      setMessages(subagentRuns.withResults(loaded.value.messages));
      setSubagent(loaded.value.subagent);
      setHistory({ status: "loaded" });
    }

    void hydrateMessages();

    return () => {
      cancelled = true;
    };
  }, [sessionId, attempt, navigate, setMessages]);

  /** `name` is what `/undo` calls it. */
  function openTurn(name: string, agent: TurnAgent, typed = name) {
    setTurnOpen(true);
    setHasFailed(false);
    // Named here, so its Turn can be found by it for "revert to here".
    const turn = { id: crypto.randomUUID(), isClosed: false, agent, typed };
    turnRef.current = turn;
    checkpoints.beginTurn(name, turn.id);
    void sessionFolders.remember(sessionId, workspaceRoot);
    return turn;
  }

  /**
   * Sends the user's message, which opens a Turn. `typed` is what comes back
   * if it can't be sent.
   */
  function submit(text: string, agent: TurnAgent, typed = text) {
    send(text, openTurn(text, agent, typed).id);
  }

  /**
   * Runs what a slash command runs, in the Turn that its message then goes
   * out in. Gives why it wasn't sent; the Turn is over then, and `/undo`
   * takes back what it changed.
   */
  async function runCommand({
    command,
    typed,
    agent,
  }: CommandRun): Promise<NotSent | null> {
    const lastSent = messagesRef.current.findLast(
      ({ role }) => role === "user",
    );
    const turn = openTurn(typed, agent);
    isRunningCommandRef.current = true;
    const { signal, done } = runningTools.watch(turn.id);
    let isSent = false;
    try {
      const rendered = await command.render(
        hasBash(agent)
          ? {
              runTool: createGuardedRunTool({
                ...toolOptions,
                ...limitsOf(agent),
                // The user's commands: the agent made none of them.
                repeatedCalls: null,
              }),
              signal,
              onCommand: setRunningCommand,
            }
          : null,
      );
      if (!rendered.ok) {
        return rendered;
      }
      send(rendered.text, turn.id);
      isSent = true;
      return null;
    } catch (error) {
      // Such as a project folder that is gone.
      return {
        isStopped: false,
        message: error instanceof Error ? error.message : String(error),
      };
    } finally {
      done();
      isRunningCommandRef.current = false;
      setRunningCommand(null);
      if (!isSent) {
        checkpoints.markUnsent(lastSent?.id ?? null);
        turn.isClosed = true;
        setTurnOpen(false);
      }
    }
  }

  function send(text: string, messageId: string) {
    const parts: CodingAgentUIMessage["parts"] = [{ type: "text", text }];
    const undone = checkpoints.takeNote();
    if (undone !== null) {
      parts.unshift({ type: "data-undo", data: undone });
    }
    void sendMessage({ id: messageId, parts });
  }

  const describeTurnAgent = (agent: TurnAgent) => ({
    mode: agent.mode,
    name: definitionOf(agent)?.name ?? null,
    modelId: modelOf(agent, modelId),
  });

  const isReplying = status === "submitted" || status === "streaming";
  const isBusy = isReplying || turnOpen;

  // However a turn ends, it is no longer busy then.
  useEffect(() => (isBusy ? keepAwake() : undefined), [isBusy]);

  /** Stops the running tools, then the reply. */
  function stopTurn() {
    // The tools first: the stream ends only after their results.
    closeTurn();
    if (isRunningCommandRef.current) {
      // Nothing was sent yet, and `runCommand` ends the turn.
      return;
    }
    void stop();
    const reply = messages.at(-1);
    const waitsForTools =
      reply?.role === "assistant" &&
      reply.parts.some(
        (part) => isToolUIPart(part) && part.state === "input-available",
      );
    if (!isReplying && waitsForTools) {
      // The reply is over, and only its subagents were still at work.
      void endTurn(reply.id, messages, "stopped");
    } else if (!isReplying) {
      setTurnOpen(false);
    }
  }

  return {
    messages,
    status,
    hydrated: history.status === "loaded",
    /** Why the history isn't there, until it is asked for again. */
    loadFailure: history.status === "failed" ? history.reason : null,
    loadAgain: () => setAttempt((count) => count + 1),
    subagent,
    turnOpen,
    /** Who works on the open Turn: its file can have changed meanwhile. */
    turnAgent: turnOpen ? describeTurnAgent(turnRef.current.agent) : null,
    isBusy,
    /** The last Turn ended in an error. */
    hasFailed,
    submit,
    runCommand,
    runningCommand,
    stopTurn,
    runningCheck,
    skipChecks,
    compacting,
    compact: () => compact({ messages, mode, modelId }),
    cancelCompact,
    runBudgetCommand,
    undo,
  };
}

function toastBehind() {
  toast.warning("Part of this session is missing here", {
    description:
      "It has a message that isn't shown, perhaps from another window, and the model doesn't see it either. To go on with all of it, leave with Esc and open the session again with /sessions.",
    duration: 15_000,
  });
}
