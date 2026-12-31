import {
  applyPatchInput,
  applyPatchOutput,
  bashInput,
  bashOutput,
  bashOutputInput,
  bashOutputOutput,
  type DiagnosticsOutput,
  deleteFileInput,
  deleteFileOutput,
  diagnosticsInput,
  diagnosticsReport,
  editFileInput,
  editFileOutput,
  gitCommitInput,
  gitDiffInput,
  gitDiffOutput,
  gitPushInput,
  gitRunOutput,
  gitStatusOutput,
  globInput,
  globOutput,
  grepInput,
  grepOutput,
  listDirectoryInput,
  listDirectoryOutput,
  multiEditInput,
  parseChatError,
  parsePatch,
  pathsOfPatch,
  questionInput,
  questionOutput,
  readFileInput,
  readFileOutput,
  type TaskOutcome,
  taskInput,
  taskOutput,
  todoWriteOutput,
  withoutShownFiles,
  writeFileInput,
  writeFileOutput,
} from "newcode-ai";
import { plainLine } from "newcode-ai/client";
import { isKnownAgent } from "./known-agents";
import { oneLine } from "./one-line";

type ToolSummaryState = "input-available" | "output-available" | "output-error";

type FormatToolSummaryArgs = {
  name: string;
  state: ToolSummaryState;
  input: unknown;
  output?: unknown;
  errorText?: string;
};

const maxCommandLength = 72;

export function formatToolSummary({
  name,
  state,
  input,
  output,
  errorText,
}: FormatToolSummaryArgs) {
  const action = formatToolAction(name, input);

  if (state === "input-available") {
    return `[tool: ${name}] ${action}`;
  }

  if (state === "output-error") {
    // Permission was refused. The lines after the first are for the model.
    if (errorText?.startsWith("Not run.")) {
      return `[tool: ${name}] ${action}: ${errorText.split("\n")[0]}`;
    }
    return `[tool: ${name}] ${action} failed: ${withoutShownFiles(inWords(errorText ?? "")) || "Unknown error"}`;
  }

  return `[tool: ${name}] ${formatToolResult(name, input, output)}`;
}

/** In messages stored by an older server, the error is JSON. */
function inWords(errorText: string): string {
  return parseChatError(errorText)?.message ?? errorText;
}

function formatToolAction(name: string, input: unknown) {
  switch (name) {
    case "read_file": {
      const parsed = readFileInput.safeParse(input);
      return parsed.success ? `reading ${parsed.data.path}` : "reading file";
    }
    case "write_file": {
      const parsed = writeFileInput.safeParse(input);
      return parsed.success ? `writing ${parsed.data.path}` : "writing file";
    }
    case "edit_file": {
      const parsed = editFileInput.safeParse(input);
      return parsed.success ? `editing ${parsed.data.path}` : "editing file";
    }
    case "multi_edit": {
      const parsed = multiEditInput.safeParse(input);
      if (!parsed.success) return "editing file";
      const count = parsed.data.edits.length;
      return `editing ${parsed.data.path} (${count} ${count === 1 ? "edit" : "edits"})`;
    }
    case "apply_patch": {
      const parsed = applyPatchInput.safeParse(input);
      const operations = parsed.success ? parsePatch(parsed.data.patch) : null;
      return operations?.ok
        ? `patching ${pathsOfPatch(operations.value).join(", ")}`
        : "applying a patch";
    }
    case "delete_file": {
      const parsed = deleteFileInput.safeParse(input);
      return parsed.success ? `deleting ${parsed.data.path}` : "deleting file";
    }
    case "list_directory": {
      const parsed = listDirectoryInput.safeParse(input);
      if (!parsed.success) return "listing directory";
      return parsed.data.recursive
        ? `listing ${parsed.data.path} recursively`
        : `listing ${parsed.data.path}`;
    }
    case "grep": {
      const parsed = grepInput.safeParse(input);
      if (!parsed.success) return "searching files";
      const scope = parsed.data.path ? ` in ${parsed.data.path}` : "";
      const glob = parsed.data.glob ? ` (${parsed.data.glob})` : "";
      return `searching for "${parsed.data.pattern}"${scope}${glob}`;
    }
    case "glob": {
      const parsed = globInput.safeParse(input);
      if (!parsed.success) return "finding files";
      const scope = parsed.data.path ? ` in ${parsed.data.path}` : "";
      return `finding ${parsed.data.pattern}${scope}`;
    }
    case "git_status": {
      return "checking git status";
    }
    case "git_diff": {
      const parsed = gitDiffInput.safeParse(input);
      if (!parsed.success) return "checking git diff";
      const scope = parsed.data.path ? ` for ${parsed.data.path}` : "";
      return parsed.data.staged
        ? `checking staged git diff${scope}`
        : `checking git diff${scope}`;
    }
    case "git_commit": {
      const parsed = gitCommitInput.safeParse(input);
      if (!parsed.success) return "committing";
      return `committing ${truncateCommand(oneLine(parsed.data.message))}`;
    }
    case "git_push": {
      const parsed = gitPushInput.safeParse(input);
      if (!parsed.success) return "pushing";
      return `pushing ${parsed.data.branch} to ${parsed.data.remote}`;
    }
    case "diagnostics": {
      const parsed = diagnosticsInput.safeParse(input);
      return `type checking ${parsed.data?.path ?? "the project"}`;
    }
    case "bash_output": {
      const parsed = bashOutputInput.safeParse(input);
      if (!parsed.success) return "reading a background command";
      return `${parsed.data.stop === true ? "stopping" : "reading"} background command ${parsed.data.id}`;
    }
    case "bash": {
      const parsed = bashInput.safeParse(input);
      return parsed.success
        ? `running ${truncateCommand(parsed.data.command)}`
        : "running command";
    }
    case "todo_write": {
      return "updating the task list";
    }
    case "question": {
      const parsed = questionInput.safeParse(input);
      return parsed.success
        ? `asking: ${truncateCommand(oneLine(parsed.data.question))}`
        : "asking you";
    }
    case "task": {
      const parsed = taskInput.safeParse(input);
      return parsed.success
        ? `${subagentLabel(parsed.data.agent)}: ${truncateCommand(oneLine(parsed.data.description))}`
        : "starting a subagent";
    }
    default:
      return "running";
  }
}

function formatToolResult(name: string, input: unknown, output: unknown) {
  switch (name) {
    case "read_file": {
      const parsedInput = readFileInput.safeParse(input);
      const parsedOutput = readFileOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const path = parsedInput.success ? `${parsedInput.data.path}: ` : "";
      return `${path}${parsedOutput.data.totalLines} lines${formatTruncated(parsedOutput.data.truncated)}`;
    }
    case "write_file": {
      const parsedInput = writeFileInput.safeParse(input);
      const parsedOutput = writeFileOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const path = parsedInput.success ? `${parsedInput.data.path}: ` : "";
      const { bytesWritten, created, change, diagnostics } = parsedOutput.data;
      const errors = typeErrors(diagnostics);
      if (change === undefined) {
        return `${path}${bytesWritten} bytes written${errors}`;
      }
      const lines = `${change.totalLines} lines`;
      return created
        ? `${path}new, ${lines}${errors}`
        : `${path}${lines} ${lineCounts(change)}${errors}`;
    }
    case "edit_file":
    case "multi_edit": {
      const parsedPath = editFileInput.pick({ path: true }).safeParse(input);
      const parsedOutput = editFileOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const path = parsedPath.success ? `${parsedPath.data.path}: ` : "";
      const { replacements, change, diagnostics } = parsedOutput.data;
      const errors = typeErrors(diagnostics);
      return change === undefined
        ? `${path}${replacements} replacements${errors}`
        : `${path}${lineCounts(change)}${errors}`;
    }
    case "apply_patch": {
      const parsedOutput = applyPatchOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const { files, diagnostics } = parsedOutput.data;
      const changes = files.flatMap(({ change }) =>
        change === null ? [] : [change],
      );
      const total = {
        linesAdded: changes.reduce((sum, each) => sum + each.linesAdded, 0),
        linesRemoved: changes.reduce((sum, each) => sum + each.linesRemoved, 0),
      };
      const named = files.map(({ action, path }) => `${action} ${path}`);
      return `${named.join(", ")}: ${lineCounts(total)}${typeErrors(diagnostics)}`;
    }
    case "delete_file": {
      const parsedInput = deleteFileInput.safeParse(input);
      const parsedOutput = deleteFileOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      return parsedInput.success
        ? `deleted ${parsedInput.data.path}`
        : "deleted file";
    }
    case "list_directory": {
      const parsedInput = listDirectoryInput.safeParse(input);
      const parsedOutput = listDirectoryOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const path = parsedInput.success ? `${parsedInput.data.path}: ` : "";
      return `${path}${parsedOutput.data.entries.length} entries${formatTruncated(parsedOutput.data.truncated)}`;
    }
    case "grep": {
      const parsedOutput = grepOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      return `${parsedOutput.data.matches.length} matches${formatTruncated(parsedOutput.data.truncated)}${formatSkipped(parsedOutput.data.skipped, "not searched")}`;
    }
    case "glob": {
      const parsedOutput = globOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      return `${parsedOutput.data.paths.length} paths${formatTruncated(parsedOutput.data.truncated)}`;
    }
    case "git_status": {
      const parsedOutput = gitStatusOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const state = parsedOutput.data.clean ? "clean" : "dirty";
      return `${parsedOutput.data.branch || "detached"}: ${state}, ${parsedOutput.data.changed.length} changed`;
    }
    case "git_diff": {
      const parsedOutput = gitDiffOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      return `${parsedOutput.data.diff.length} chars${formatTruncated(parsedOutput.data.truncated)}${formatSkipped(parsedOutput.data.skipped, "left out")}`;
    }
    case "git_commit":
    case "git_push": {
      const parsedOutput = gitRunOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const { done, commit, output: text } = parsedOutput.data;
      if (!done) {
        const reason = gitFailure(text);
        return `${formatToolAction(name, input)}: failed${reason === null ? "" : `: ${reason}`}`;
      }
      return commit === null ? "pushed" : `committed ${commit.slice(0, 7)}`;
    }
    case "bash": {
      const parsedInput = bashInput.safeParse(input);
      const parsedOutput = bashOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const command = parsedInput.success
        ? `${truncateCommand(parsedInput.data.command)}: `
        : "";
      const { exitCode, timedOut, stopped, truncated, backgroundId } =
        parsedOutput.data;
      if (backgroundId !== undefined) {
        return `${command}running in the background as ${backgroundId}`;
      }
      const ending =
        stopped === true
          ? "stopped by you"
          : `exit ${exitCode}${timedOut ? ", timed out" : ""}`;
      return `${command}${ending}${formatTruncated(truncated)}`;
    }
    case "diagnostics": {
      const parsedOutput = diagnosticsReport.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const { path } = diagnosticsInput.safeParse(input).data ?? {};
      return `${path ?? "the project"}: ${errorCount(parsedOutput.data.total)}`;
    }
    case "bash_output": {
      const parsedInput = bashOutputInput.safeParse(input);
      const parsedOutput = bashOutputOutput.safeParse(output);
      if (!parsedInput.success || !parsedOutput.success) {
        return `${formatToolAction(name, input)} done`;
      }
      const { running, exitCode, output: text } = parsedOutput.data;
      const lines = text === "" ? 0 : text.trimEnd().split("\n").length;
      const ending = running ? "still running" : `exit ${exitCode}`;
      return `background command ${parsedInput.data.id}: ${lines} new ${lines === 1 ? "line" : "lines"}, ${ending}`;
    }
    case "todo_write": {
      const parsedOutput = todoWriteOutput.safeParse(output);
      if (!parsedOutput.success) return "task list updated";
      const { done, total } = parsedOutput.data;
      return `task list: ${done} of ${total} done`;
    }
    case "question": {
      const parsedOutput = questionOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      return `${formatToolAction(name, input)} → ${truncateCommand(oneLine(parsedOutput.data.answer))}`;
    }
    case "task": {
      const parsedOutput = taskOutput.safeParse(output);
      if (!parsedOutput.success) return `${formatToolAction(name, input)} done`;
      const { outcome, reason, files } = parsedOutput.data;
      const changed =
        files === undefined || files.total === 0
          ? ""
          : `, ${files.total} ${files.total === 1 ? "file" : "files"} changed`;
      return `${formatToolAction(name, input)} → ${describeOutcome(outcome, reason)}${changed}`;
    }
    default:
      return "done";
  }
}

/** A stored call can name one that a newer newcode or a file had. */
export const subagentLabel = (agent: string): string =>
  isKnownAgent(agent) ? agent : `unknown subagent "${oneLine(agent, 40)}"`;

/** How a subagent ended, for the user. */
function describeOutcome(outcome: TaskOutcome, reason: string | undefined) {
  switch (outcome) {
    case "completed":
      return "done";
    case "request_limit":
      return "reached its limit of requests";
    case "out_of_credits":
      return "stopped: your credits ran out";
    case "over_budget":
      return "stopped: the session's budget is used up";
    case "failed":
      return `failed: ${reason ?? "no reason given"}`;
    case "stopped":
      return "stopped by you";
  }
}

/** For the end of an edit's line. A clean file needs no words. */
function typeErrors(diagnostics: DiagnosticsOutput | undefined) {
  return diagnostics === undefined || diagnostics.total === 0
    ? ""
    : `, ${errorCount(diagnostics.total)}`;
}

function errorCount(total: number) {
  if (total === 0) return "no type errors";
  return `${total} type ${total === 1 ? "error" : "errors"}`;
}

function lineCounts({
  linesAdded,
  linesRemoved,
}: {
  linesAdded: number;
  linesRemoved: number;
}) {
  return `+${linesAdded} -${linesRemoved}`;
}

function truncateCommand(command: string) {
  if (command.length <= maxCommandLength) return command;
  return `${command.slice(0, maxCommandLength - 3)}...`;
}

const MAX_REASON_LENGTH = 200;

/**
 * The line that says why a commit or push failed: the branch that was
 * rejected, or what git calls fatal, which advice can follow. Or else what
 * came last, which is where a hook and newcode itself give the reason.
 */
function gitFailure(output: string): string | null {
  const lines = output
    .split("\n")
    .map((line) => plainLine(line))
    .filter((line) => line !== "" && !line.startsWith("hint:"));
  const reason =
    lines.find((line) => line.startsWith("! [")) ??
    lines.findLast((line) => line.startsWith("fatal: ")) ??
    lines.at(-1) ??
    null;
  return reason === null || reason.length <= MAX_REASON_LENGTH
    ? reason
    : `${reason.slice(0, MAX_REASON_LENGTH - 1)}…`;
}

/** Files that may hold secrets, or that the user's rules keep back. */
function formatSkipped(
  skipped: { fileCount: number } | undefined,
  what: string,
): string {
  return skipped === undefined
    ? ""
    : `, ${skipped.fileCount} ${skipped.fileCount === 1 ? "file" : "files"} ${what}`;
}

function formatTruncated(truncated: boolean) {
  return truncated ? ", truncated" : "";
}
