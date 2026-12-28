import { getModeConfig, type Mode, type ToolModel, toolsFor } from "../modes";
import { bash, bashOutput } from "./bash";
import type { AiToolMap, ToolHandlerMap } from "./definition";
import {
  defineAiTool,
  defineToolHandler,
  jsonOutput,
  modelOutputFor,
} from "./definition";
import { diagnostics } from "./diagnostics-tool";
import { applyPatch, editFile, multiEdit } from "./edit-tools";
import { gitCommit, gitPush } from "./git-tools";
import { question } from "./question";
import {
  deleteFile,
  gitDiff,
  gitStatus,
  glob,
  grep,
  listDirectory,
  readFile,
  writeFile,
} from "./runners";
import { isToolName, storedTaskInput, type ToolName, toolSpecs } from "./specs";
import { task } from "./task";
import { todoWrite } from "./todos";

export const allCodingTools = {
  read_file: defineAiTool(toolSpecs.read_file),
  write_file: defineAiTool(toolSpecs.write_file),
  delete_file: defineAiTool(toolSpecs.delete_file),
  edit_file: defineAiTool(toolSpecs.edit_file),
  multi_edit: defineAiTool(toolSpecs.multi_edit),
  apply_patch: defineAiTool(toolSpecs.apply_patch),
  list_directory: defineAiTool(toolSpecs.list_directory),
  glob: defineAiTool(toolSpecs.glob),
  grep: defineAiTool(toolSpecs.grep),
  git_status: defineAiTool(toolSpecs.git_status),
  git_diff: defineAiTool(toolSpecs.git_diff),
  git_commit: defineAiTool(toolSpecs.git_commit),
  git_push: defineAiTool(toolSpecs.git_push),
  diagnostics: defineAiTool(toolSpecs.diagnostics),
  bash_output: defineAiTool(toolSpecs.bash_output),
  todo_write: defineAiTool(toolSpecs.todo_write),
  question: defineAiTool(toolSpecs.question),
  task: defineAiTool(toolSpecs.task),
  bash: defineAiTool(toolSpecs.bash),
} satisfies AiToolMap<typeof toolSpecs>;

/**
 * For reading a conversation, never for a model: what a `task` call may name
 * has changed, and will again.
 */
export const storedCodingTools = {
  ...allCodingTools,
  task: defineAiTool({ ...toolSpecs.task, inputSchema: storedTaskInput }),
};

export const allCodingToolHandlers = {
  read_file: defineToolHandler(toolSpecs.read_file, readFile),
  write_file: defineToolHandler(toolSpecs.write_file, writeFile),
  delete_file: defineToolHandler(toolSpecs.delete_file, deleteFile),
  edit_file: defineToolHandler(toolSpecs.edit_file, editFile),
  multi_edit: defineToolHandler(toolSpecs.multi_edit, multiEdit),
  apply_patch: defineToolHandler(toolSpecs.apply_patch, applyPatch),
  list_directory: defineToolHandler(toolSpecs.list_directory, listDirectory),
  glob: defineToolHandler(toolSpecs.glob, glob),
  grep: defineToolHandler(toolSpecs.grep, grep),
  git_status: defineToolHandler(toolSpecs.git_status, gitStatus),
  git_diff: defineToolHandler(toolSpecs.git_diff, gitDiff),
  git_commit: defineToolHandler(toolSpecs.git_commit, gitCommit),
  git_push: defineToolHandler(toolSpecs.git_push, gitPush),
  diagnostics: defineToolHandler(toolSpecs.diagnostics, diagnostics),
  bash_output: defineToolHandler(toolSpecs.bash_output, bashOutput),
  todo_write: defineToolHandler(toolSpecs.todo_write, todoWrite),
  question: defineToolHandler(toolSpecs.question, question),
  task: defineToolHandler(toolSpecs.task, task),
  bash: defineToolHandler(toolSpecs.bash, bash),
} satisfies ToolHandlerMap<typeof toolSpecs>;

function pickToolEntries<TMap extends Record<string, unknown>>(
  source: TMap,
  allowedTools: readonly (keyof TMap & string)[],
) {
  const picked: Partial<TMap> = {};

  for (const toolName of allowedTools) {
    picked[toolName] = source[toolName];
  }

  return picked;
}

/** The tools the model is given: those of the mode that it gets. */
export function getCodingToolsForMode(mode: Mode, model?: ToolModel) {
  return pickCodingTools(toolsFor(mode, model));
}

export function pickCodingTools(names: readonly ToolName[]) {
  return pickToolEntries(allCodingTools, names);
}

/** Every tool of the mode runs, whichever model asked for it. */
export function getCodingToolHandlersForMode(mode: Mode) {
  return pickToolEntries(
    allCodingToolHandlers,
    getModeConfig(mode).allowedTools,
  );
}

/**
 * What the model reads of a tool's output, as the CLI's history gives it:
 * for those who send tool results to the model themselves, like the evals.
 */
export function modelOutputOf(name: string, output: unknown) {
  return isToolName(name)
    ? modelOutputFor(toolSpecs[name], output)
    : jsonOutput(output);
}
