import type { ToolCallWatch, ToolRunner } from "./definition";
import type { TaskInput, TaskOutput, toolSpecs } from "./specs";

/**
 * Starts a subagent and resolves with how it ended. Rejects only when it
 * couldn't be started.
 */
export type RunTask = (
  task: TaskInput,
  call: Pick<ToolCallWatch, "signal" | "toolCallId">,
) => Promise<TaskOutput>;

/**
 * Changes nothing itself: each tool call of the subagent is checked and
 * recorded on its own.
 */
export const task: ToolRunner<(typeof toolSpecs)["task"]> = async function task(
  _workspaceRoot,
  input,
  options = {},
) {
  if (options.runTask === undefined) {
    throw new Error("Subagents can't run here. Do the work yourself.");
  }
  const { signal, toolCallId } = options;
  return options.runTask(input, { signal, toolCallId });
};
