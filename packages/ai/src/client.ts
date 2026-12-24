import { realpathSync } from "node:fs";
import type {
  ChatAddToolOutputFunction,
  ChatOnToolCallCallback,
  UIMessage,
} from "ai";
import { validateUIMessages } from "ai";
import type { Checkpoints } from "./checkpoints/checkpoints";
import type { Diagnostics } from "./diagnostics/diagnostics";
import type { FileReads } from "./edits/file-reads";
import { messageDataSchemas } from "./message-data";
import { messageMetadataSchema } from "./message-metadata";
import { getModeConfig, type Mode } from "./modes";
import type { Permissions } from "./permissions/permissions";
import type { Sandbox } from "./sandbox/sandbox";
import type { CodingAgentUIMessage } from "./server";
import type { CallSchedule } from "./subagents/call-schedule";
import type { BackgroundCommands } from "./tools/background-commands";
import type { ToolCallWatch, ToolOutput } from "./tools/definition";
import { withDiagnostics } from "./tools/diagnostics-tool";
import type { AskUser } from "./tools/question";
import { allCodingTools, getCodingToolHandlersForMode } from "./tools/registry";
import { isToolName, type ToolName, type toolSpecs } from "./tools/specs";
import type { RunTask } from "./tools/task";

export {
  type CheckpointNotice,
  type Checkpoints,
  type FileDiff,
  openCheckpoints,
  type RedoResult,
  type TurnDiff,
  type TurnSummary,
  type UndoResult,
} from "./checkpoints/checkpoints";
export type { FoundCheck } from "./checks/find-checks";
export { allowChecks, evaluateChecks } from "./checks/rule";
export {
  type AllowChecks,
  createTurnChecker,
  type TurnEnd,
} from "./checks/turn-checker";
export {
  createDiagnostics,
  type Diagnostics,
} from "./diagnostics/diagnostics";
export { createFileReads, type FileReads } from "./edits/file-reads";
export {
  createPermissions,
  type PermissionAnswer,
  PermissionDeniedError,
  type PermissionRequest,
  type Permissions,
} from "./permissions/permissions";
export { withheldNames } from "./permissions/shell-env";
export { recordProcesses, stopLeftovers } from "./processes/leftovers";
export {
  type DiscoverProjectContextOptions,
  discoverProjectContext,
} from "./project-context/discover";
export { createSandbox, type Sandbox } from "./sandbox/sandbox";
export {
  type CallSchedule,
  createCallSchedule,
} from "./subagents/call-schedule";
export {
  type BackgroundCommands,
  createBackgroundCommands,
} from "./tools/background-commands";
export { bash } from "./tools/bash";
export type { ToolCallWatch } from "./tools/definition";
export { applyPatch, editFile, multiEdit } from "./tools/edit-tools";
export type { AskUser } from "./tools/question";
export {
  deleteFile,
  gitDiff,
  gitStatus,
  glob,
  grep,
  listDirectory,
  readFile,
  writeFile,
} from "./tools/runners";
export { resolveWithinWorkspace } from "./workspace";

const STOPPED_BEFORE_RUN = "Not run. The user stopped the turn.";

export type RunTool = {
  <T extends ToolName>(
    name: T,
    input: unknown,
    watch?: ToolCallWatch,
  ): Promise<ToolOutput<(typeof toolSpecs)[T]>>;
  (name: string, input: unknown, watch?: ToolCallWatch): Promise<unknown>;
};

// Capture the canonical (realpath'd) workspace root once at CLI startup.
// Runtimes get a `runTool(name, input)` closure with that root baked in;
// the resolver only needs to do a prefix check from here on.
export function createRunTool({
  workspaceRoot,
  mode,
  sandbox,
  reads,
  background,
  diagnostics,
  askUser,
  runTask,
  getPassEnv = () => [],
}: {
  workspaceRoot: string;
  mode: Mode;
  /** Where `bash` runs (ADR-0017). */
  sandbox: Sandbox;
  /**
   * What the model has seen of each file. One for the whole Session: it
   * outlives a change of mode, which makes a new `runTool`.
   */
  reads: FileReads;
  /** Keeps what `bash` leaves running. Whoever makes it closes it. */
  background?: BackgroundCommands;
  /** Finds type errors. Whoever makes it closes it. */
  diagnostics?: Diagnostics;
  /** Puts the agent's questions to the user. Without it, none are asked. */
  askUser?: AskUser;
  /** Runs a subagent for `task`. Without it, that refuses. */
  runTask?: RunTask;
  /**
   * Variables of the user's environment that `bash` may see, by name. Read for
   * each command, so the user can add one without starting again.
   */
  getPassEnv?: () => readonly string[];
}): RunTool {
  const root = realpathSync(workspaceRoot);
  const toolHandlers = getCodingToolHandlersForMode(mode);

  function runTool<T extends ToolName>(
    name: T,
    input: unknown,
    watch?: ToolCallWatch,
  ): Promise<ToolOutput<(typeof toolSpecs)[T]>>;
  function runTool(
    name: string,
    input: unknown,
    watch?: ToolCallWatch,
  ): Promise<unknown>;
  async function runTool(
    name: string,
    input: unknown,
    watch: ToolCallWatch = {},
  ): Promise<unknown> {
    if (!isToolName(name)) {
      throw new Error(`Unknown tool: ${name}`);
    }

    if (!(name in toolHandlers)) {
      throw new Error(`Tool ${name} is not available in ${mode} mode`);
    }

    const toolHandler = toolHandlers[name];
    if (!toolHandler) {
      throw new Error(`Tool ${name} is not available in ${mode} mode`);
    }

    return toolHandler(root, input, {
      ...watch,
      passEnv: getPassEnv(),
      sandbox,
      reads,
      ...(background === undefined ? {} : { background }),
      ...(diagnostics === undefined ? {} : { diagnostics }),
      ...(askUser === undefined ? {} : { askUser }),
      ...(runTask === undefined ? {} : { runTask }),
    });
  }

  return runTool;
}

/**
 * Runs the agent's tool calls: asks for permission, records what the tool
 * changes for `/undo`, then looks for type errors in it. The only way to run
 * one for the agent, so that none goes around these. A command leaves the
 * sandbox only where the permissions say so.
 */
export function createGuardedRunTool({
  checkpoints,
  permissions,
  ...options
}: Parameters<typeof createRunTool>[0] & {
  checkpoints: Pick<Checkpoints, "record">;
  permissions: Permissions;
}): (name: string, input: unknown, watch?: ToolCallWatch) => Promise<unknown> {
  const workspaceRoot = realpathSync(options.workspaceRoot);
  const inside = createRunTool(options);
  const outside = createRunTool({
    ...options,
    sandbox: { isOn: false, reason: "the user let this command out" },
  });
  const allowedTools: readonly string[] = getModeConfig(
    options.mode,
  ).allowedTools;

  return async function runGuarded(name, input, watch = {}) {
    // A tool this mode lacks is refused by itself; there is nothing to ask.
    // Before recording: what the user saves while deciding is theirs.
    const { outsideSandbox } = allowedTools.includes(name)
      ? await permissions.check(name, input)
      : { outsideSandbox: false };
    const { signal } = watch;
    if (signal?.aborted === true) {
      throw new Error(STOPPED_BEFORE_RUN);
    }
    // Only bash leaves: the git tools run their hooks in the sandbox anyway.
    const runTool = outsideSandbox && name === "bash" ? outside : inside;
    const output = await checkpoints.record(name, input, () =>
      runTool(name, input, watch),
    );
    // After recording too: what the user saves meanwhile is theirs.
    return withDiagnostics(
      {
        workspaceRoot,
        diagnostics: options.diagnostics,
        signal,
      },
      name,
      input,
      output,
    );
  };
}

export async function validateCodingAgentMessages(
  messages: unknown[],
): Promise<CodingAgentUIMessage[]> {
  if (messages.length === 0) {
    return [];
  }

  return validateUIMessages<CodingAgentUIMessage>({
    messages,
    metadataSchema: messageMetadataSchema.optional(),
    dataSchemas: messageDataSchemas,
    tools: allCodingTools,
  });
}

// Factory for `useChat`'s `onToolCall`. `addToolOutput` only exists *after*
// `useChat` returns, but we need `onToolCall` *before* it's called — so we
// take a getter the caller wires to a ref. Standard React pattern.
//
// The AI SDK waits for what this returns before it reads on, and so runs a
// step's calls one at a time. It isn't made to wait for a `task`, or the next
// one couldn't run beside it: `schedule` says what waits for what.
export function createOnToolCall<UI_MESSAGE extends UIMessage>({
  schedule,
  watchCall,
  getAddToolOutput,
  ...options
}: Parameters<typeof createGuardedRunTool>[0] & {
  /** One for the whole Session, like `reads`. */
  schedule: CallSchedule;
  /** Follows a call from when it is made, and can stop it. */
  watchCall?: (toolCallId: string) => ToolCallWatch & { done(): void };
  getAddToolOutput: () => ChatAddToolOutputFunction<UI_MESSAGE>;
}): ChatOnToolCallCallback<UI_MESSAGE> {
  const runTool = createGuardedRunTool(options);

  return async function onToolCall({ toolCall }) {
    // Required for type narrowing per AI SDK docs — without this,
    // toolCall.toolName widens to string and addToolOutput rejects it.
    if (toolCall.dynamic) return;
    const { toolName, toolCallId, input } = toolCall;

    async function runAndAnswer() {
      const watch = watchCall?.(toolCallId);
      try {
        const output = await schedule.run(toolName, input, async () => {
          // It may have been stopped while it waited for others.
          if (watch?.signal?.aborted === true) {
            throw new Error(STOPPED_BEFORE_RUN);
          }
          return runTool(toolName, input, { ...watch, toolCallId });
        });
        // No await — avoids potential deadlocks per AI SDK guidance.
        getAddToolOutput()({ tool: toolName, toolCallId, output });
      } catch (err) {
        getAddToolOutput()({
          tool: toolName,
          toolCallId,
          state: "output-error",
          errorText: err instanceof Error ? err.message : String(err),
        });
      } finally {
        watch?.done();
      }
    }

    const answered = runAndAnswer();
    if (toolName !== "task") {
      await answered;
    }
  };
}
