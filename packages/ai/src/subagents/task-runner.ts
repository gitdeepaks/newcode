import type { ChatTransport, UIMessage } from "ai";
import type { Checkpoints } from "../checkpoints/checkpoints";
import { canChangeFiles } from "../checkpoints/tool-files";
import { listFiles } from "../checkpoints/undo-note";
import type {
  AgentDefinition,
  CustomAgent,
} from "../definitions/agent-definition";
import { createFileReads } from "../edits/file-reads";
import { type CodingModelId, getCodingModel } from "../models";
import { getModeConfig, type Mode } from "../modes";
import { withLimits } from "../permissions/limits";
import { createBackgroundCommands } from "../tools/background-commands";
import { createRepeatedCalls } from "../tools/repeated-calls";
import { createGuardedRunTool, STOPPED_BEFORE_RUN } from "../tools/run-tool";
import type { TaskInput } from "../tools/specs";
import type { RunTask } from "../tools/task";
import { subagentSchema } from "./registry";
import { runSubagent } from "./run-subagent";
import {
  type Subagent,
  subagentTraits,
  toModelText,
  whyNotStartable,
} from "./subagent";

/** What a running subagent shows of itself. */
export type SubagentProgress = {
  task: TaskInput;
  sessionId: string;
  messages: readonly UIMessage[];
};

/**
 * Runs `task` calls: makes the child session, then works in it with the
 * parent's own permission check, sandbox and `/undo` record (ADR-0002). What
 * a subagent has read, how often it made a call and what it leaves running are
 * its own, and end with it.
 */
export function createTaskRunner({
  getParent,
  startSession,
  transportTo,
  onProgress = () => {},
  checkpoints,
  permissions,
  ...toolOptions
}: Pick<
  Parameters<typeof createGuardedRunTool>[0],
  "workspaceRoot" | "sandbox" | "permissions" | "diagnostics" | "getPassEnv"
> & {
  /** The parent's, so its turn has what its subagents changed. */
  checkpoints: Pick<Checkpoints, "record" | "watchChanges" | "knownChanges">;
  /** Read again for each call: the user can change either meanwhile. */
  getParent: () => {
    mode: Mode;
    modelId: CodingModelId;
    /** From a file: what it may not do, its subagents may not either. */
    agent?: AgentDefinition | null;
    /** Those from files that it may start, as they are for this Turn. */
    subagents?: readonly CustomAgent[];
  };
  /** Makes the child session on the server. Throws with why it couldn't. */
  startSession: (
    child: { agent: Subagent; mode: Mode; modelId: CodingModelId },
    signal: AbortSignal | undefined,
  ) => Promise<string>;
  transportTo: (sessionId: string) => ChatTransport<UIMessage>;
  onProgress?: (
    toolCallId: string | undefined,
    progress: SubagentProgress,
  ) => void;
}): RunTask {
  return async function runTask(task, { signal, toolCallId }) {
    const {
      mode,
      modelId,
      agent: parentAgent = null,
      subagents = [],
    } = getParent();
    const agent = findSubagent(task.agent, subagents);
    const traits = subagentTraits(agent);
    const whyNot = whyNotStartable(traits, { mode, agent: parentAgent });
    if (whyNot !== null) {
      throw new Error(`Not run. ${toModelText(whyNot)}`);
    }
    const sessionId = await startSession(
      { agent, mode, modelId },
      signal,
    ).catch((error: unknown) => {
      throw signal?.aborted === true ? new Error(STOPPED_BEFORE_RUN) : error;
    });
    const background = createBackgroundCommands();
    const tools = traits.toolsFor(getCodingModel(traits.modelFor(modelId)));
    const changesSince = tools.some(canChangeFiles)
      ? checkpoints.watchChanges()
      : null;
    const reads = createFileReads();
    const runTool = createGuardedRunTool({
      ...toolOptions,
      mode: traits.mode,
      tools,
      askedBy: traits.name,
      permissions: [parentAgent, traits.custom?.definition ?? null].reduce(
        (within, definition) =>
          definition === null
            ? within
            : withLimits(within, definition.limits, toolOptions.workspaceRoot),
        permissions,
      ),
      checkpoints,
      reads,
      repeatedCalls: createRepeatedCalls({
        workspaceRoot: toolOptions.workspaceRoot,
        checkpoints,
      }),
      background,
    });
    try {
      const output = await runSubagent({
        agent: traits.name,
        sessionId,
        prompt: task.prompt,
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

/** By the name the model gave, among those it was told of. */
function findSubagent(name: string, custom: readonly CustomAgent[]): Subagent {
  const own = subagentSchema.safeParse(name);
  const found = own.success
    ? own.data
    : custom.find(({ definition }) => definition.name === name);
  if (found === undefined) {
    throw new Error(
      `Not run. There is no subagent "${name}" for this turn. Do the work yourself, or use one that task lists.`,
    );
  }
  return found;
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
