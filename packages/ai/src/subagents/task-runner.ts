import type { ChatTransport, UIMessage } from "ai";
import type { Checkpoints } from "../checkpoints/checkpoints";
import { canChangeFiles } from "../checkpoints/tool-files";
import { listFiles } from "../checkpoints/undo-note";
import { createFileReads } from "../edits/file-reads";
import { type CodingModelId, getCodingModel } from "../models";
import { getModeConfig, type Mode } from "../modes";
import { createBackgroundCommands } from "../tools/background-commands";
import { createGuardedRunTool, STOPPED_BEFORE_RUN } from "../tools/run-tool";
import type { TaskInput } from "../tools/specs";
import type { RunTask } from "../tools/task";
import {
  getSubagentConfig,
  type SubagentName,
  subagentModelId,
  subagentTools,
} from "./registry";
import { runSubagent } from "./run-subagent";

/** What a running subagent shows of itself. */
export type SubagentProgress = {
  task: TaskInput;
  sessionId: string;
  messages: readonly UIMessage[];
};

/**
 * Runs `task` calls: makes the child session, then works in it with the
 * parent's own permission check, sandbox and `/undo` record (ADR-0002). What
 * a subagent has read and what it leaves running are its own, and end with it.
 */
export function createTaskRunner({
  getParent,
  startSession,
  transportTo,
  onProgress = () => {},
  checkpoints,
  ...toolOptions
}: Pick<
  Parameters<typeof createGuardedRunTool>[0],
  "workspaceRoot" | "sandbox" | "permissions" | "diagnostics" | "getPassEnv"
> & {
  /** The parent's, so its turn has what its subagents changed. */
  checkpoints: Pick<Checkpoints, "record" | "watchChanges">;
  /** Read again for each call: the user can change either meanwhile. */
  getParent: () => { mode: Mode; modelId: CodingModelId };
  /** Makes the child session on the server. Throws with why it couldn't. */
  startSession: (
    child: { agent: SubagentName; mode: Mode; modelId: CodingModelId },
    signal: AbortSignal | undefined,
  ) => Promise<string>;
  transportTo: (sessionId: string) => ChatTransport<UIMessage>;
  onProgress?: (
    toolCallId: string | undefined,
    progress: SubagentProgress,
  ) => void;
}): RunTask {
  return async function runTask(task, { signal, toolCallId }) {
    const { agent, prompt } = task;
    const parent = getParent();
    const sessionId = await startSession({ agent, ...parent }, signal).catch(
      (error: unknown) => {
        throw signal?.aborted === true ? new Error(STOPPED_BEFORE_RUN) : error;
      },
    );
    const background = createBackgroundCommands();
    const tools = subagentTools(
      agent,
      getCodingModel(subagentModelId(agent, parent.modelId)),
    );
    const changesSince = tools.some(canChangeFiles)
      ? checkpoints.watchChanges()
      : null;
    const reads = createFileReads();
    const runTool = createGuardedRunTool({
      ...toolOptions,
      mode: getSubagentConfig(agent).mode,
      tools,
      askedBy: agent,
      checkpoints,
      reads,
      background,
    });
    try {
      const output = await runSubagent({
        agent,
        sessionId,
        prompt,
        signal,
        transport: transportTo(sessionId),
        onRequest: reads.startRequest,
        runTool: async (name, input, watch) => {
          refuseOutsideMode(getParent().mode, name);
          return runTool(name, input, watch);
        },
        onProgress: (messages) =>
          onProgress(toolCallId, { task, sessionId, messages }),
      });
      if (changesSince === null) {
        return output;
      }
      const { files, mayHaveMissed } = await changesSince();
      return { ...output, files: { ...listFiles(files), mayHaveMissed } };
    } finally {
      background.closeAll();
    }
  };
}

/** The user may have switched to plan mode since the subagent started. */
function refuseOutsideMode(mode: Mode, tool: string): void {
  const allowed: readonly string[] = getModeConfig(mode).allowedTools;
  if (!allowed.includes(tool)) {
    throw new Error(
      `Not run. The user switched to ${mode} mode, which has no ${tool}.`,
    );
  }
}
