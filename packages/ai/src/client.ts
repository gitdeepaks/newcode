import type {
  ChatAddToolOutputFunction,
  ChatOnToolCallCallback,
  UIMessage,
} from "ai";
import { validateUIMessages } from "ai";
import { messageDataSchemas } from "./message-data";
import { messageMetadataSchema } from "./message-metadata";
import type { CodingAgentUIMessage } from "./server";
import type { CallSchedule } from "./subagents/call-schedule";
import type { ToolCallWatch } from "./tools/definition";
import { storedCodingTools } from "./tools/registry";
import { createGuardedRunTool, STOPPED_BEFORE_RUN } from "./tools/run-tool";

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
export { canChangeFiles } from "./checkpoints/tool-files";
export type { FoundCheck } from "./checks/find-checks";
export { allowChecks, evaluateChecks } from "./checks/rule";
export {
  type AllowChecks,
  createTurnChecker,
  type TurnEnd,
} from "./checks/turn-checker";
export type { FileProblem, UnreadFile } from "./definitions/definition-files";
export { projectFolder } from "./definitions/definition-places";
export { type LoadedAgent, loadAgents } from "./definitions/load-agents";
export { type LoadedCommand, loadCommands } from "./definitions/load-commands";
export { plainLine, plainText } from "./definitions/plain-line";
export {
  type CommandRunner,
  type RenderError,
  type RenderResult,
  renderCommand,
  runsCommands,
} from "./definitions/render-command";
export {
  allowFile,
  type FileTrust,
  type TrustAnswer,
  type TrustedAgent,
  type TrustedCommand,
  trustedOnly,
  trustOf,
} from "./definitions/trust";
export {
  createDiagnostics,
  type Diagnostics,
} from "./diagnostics/diagnostics";
export { createFileReads, type FileReads } from "./edits/file-reads";
export {
  type ProgramSetting,
  programSettingSchema,
} from "./git/repository-programs";
export { withLimits } from "./permissions/limits";
export {
  createPermissions,
  type PermissionAnswer,
  PermissionDeniedError,
  type PermissionRequest,
  type Permissions,
} from "./permissions/permissions";
export { withheldNames } from "./permissions/shell-env";
export { recordProcesses, stopLeftovers } from "./processes/leftovers";
export { outsideProgram } from "./processes/outside-program";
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
  createTaskRunner,
  type SubagentProgress,
} from "./subagents/task-runner";
export {
  type BackgroundCommands,
  createBackgroundCommands,
} from "./tools/background-commands";
export { bash } from "./tools/bash";
export type { ToolCallWatch } from "./tools/definition";
export { applyPatch, editFile, multiEdit } from "./tools/edit-tools";
export { writeFresh } from "./tools/fresh-file";
export type { AskUser } from "./tools/question";
export { createRepeatedCalls } from "./tools/repeated-calls";
export {
  createGuardedRunTool,
  createRunTool,
  type RunTool,
} from "./tools/run-tool";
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
export type { RunTask } from "./tools/task";
export { resolveWithinWorkspace } from "./workspace";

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
    tools: storedCodingTools,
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
          // In here, as it fails if the project is gone: a call without an
          // answer leaves the turn waiting for ever.
          const runTool = createGuardedRunTool(options);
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
