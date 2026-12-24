import type { ChatTransport, UIMessage } from "ai";
import { createFileReads } from "../edits/file-reads";
import type { CodingModelId } from "../models";
import { getCodingModel } from "../models";
import { getModeConfig, type Mode } from "../modes";
import { createBackgroundCommands } from "../tools/background-commands";
import { createGuardedRunTool } from "../tools/run-tool";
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
  ...toolOptions
}: Omit<
  Parameters<typeof createGuardedRunTool>[0],
  "mode" | "tools" | "reads" | "background" | "askUser" | "runTask"
> & {
  /** Read again for each call: the user can change either meanwhile. */
  getParent: () => { mode: Mode; modelId: CodingModelId };
  /** Makes the child session on the server. Throws with why it couldn't. */
  startSession: (child: {
    agent: SubagentName;
    mode: Mode;
    modelId: CodingModelId;
  }) => Promise<string>;
  transportTo: (sessionId: string) => ChatTransport<UIMessage>;
  onProgress?: (
    toolCallId: string | undefined,
    progress: SubagentProgress,
  ) => void;
}): RunTask {
  return async function runTask(task, { signal, toolCallId }) {
    const { agent, prompt } = task;
    const parent = getParent();
    const sessionId = await startSession({ agent, ...parent });
    const background = createBackgroundCommands();
    const runTool = createGuardedRunTool({
      ...toolOptions,
      mode: getSubagentConfig(agent).mode,
      tools: subagentTools(
        agent,
        getCodingModel(subagentModelId(agent, parent.modelId)),
      ),
      reads: createFileReads(),
      background,
    });
    try {
      return await runSubagent({
        agent,
        sessionId,
        prompt,
        signal,
        transport: transportTo(sessionId),
        runTool: async (name, input, watch) => {
          refuseOutsideMode(getParent().mode, name);
          return runTool(name, input, watch);
        },
        onProgress: (messages) =>
          onProgress(toolCallId, { task, sessionId, messages }),
      });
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
