import { z } from "zod";
import { nameFiles } from "../checkpoints/undo-note";
import { numberLines } from "../edits/line-numbers";
import { getSubagentConfig, subagentSchema } from "../subagents/registry";
import type {
  ApplyPatchOutput,
  DiagnosticsOutput,
  EditFileOutput,
  FileChangeOutput,
  GrepOutput,
  PatchedFile,
  QuestionOutput,
  ReadFileOutput,
  SkippedFiles,
  TaskOutput,
  TodoWriteOutput,
  WriteFileOutput,
} from "./specs";

/**
 * What the model reads of a file tool's output. The output itself, diff and
 * all, is for the user's screen; the model gets the diff only of what it
 * edited, to check the edit, and never the content of a file it wrote.
 */

export const APPLY_PATCH_DESCRIPTION = `Edit files with a patch. The patch is a stripped-down, file-oriented diff:

*** Begin Patch
[one or more file sections]
*** End Patch

A file section starts with one of:
*** Add File: <path>       a new file; every line after it starts with +
*** Delete File: <path>    remove a file
*** Update File: <path>    change a file; may be followed by *** Move to: <new path>

An update is one or more hunks. A hunk starts with @@, optionally followed by a line to find first, such as the class or function the change is in. Its lines start with " " (unchanged), "-" (removed) or "+" (added). Give three unchanged lines above and below each change, unless another change is that close. Mark a hunk that ends the file with *** End of File.

Example:
*** Begin Patch
*** Update File: src/app.py
@@ def greet():
-    print("Hi")
+    print("Hello")
*** End Patch

Paths are relative to the workspace root, never absolute. Read a file before updating, moving or deleting it in this session: a file you haven't read, or that changed since, is refused. Small differences in whitespace and indentation are tolerated. Nothing is changed unless every section applies.`;

const warned = z.object({ repeatWarning: z.string() });

/** What `createRepeatedCalls` added to a tool's output, if it did. */
export function repeatWarningOf(output: unknown): string | null {
  return warned.safeParse(output).data?.repeatWarning ?? null;
}

export function describeRead(output: ReadFileOutput): string {
  const { content, totalLines, truncated, startLine, lineCut, notUtf8 } =
    output;
  if (startLine === undefined) {
    return truncated
      ? `${content}\n\n(Part of a file of ${totalLines} lines.)`
      : content;
  }
  if (startLine > totalLines) {
    return `(Nothing there: the file has ${totalLines} lines.)`;
  }
  if (content === "" && totalLines === 1) {
    return "(The file is empty.)";
  }
  const lines = content.split("\n");
  const last = startLine + lines.length - 1;
  const text =
    numberLines(lines, startLine) +
    (notUtf8 === true
      ? "\n\n(This file isn't UTF-8: � stands for what can't be shown. The file tools can't change it; use bash, in its own encoding.)"
      : "");
  if (!truncated) {
    return text;
  }
  const cut =
    lineCut === true ? ` Line ${last} is longer than this and was cut.` : "";
  const next = last < totalLines ? ` To read on, pass offset: ${last}.` : "";
  return `${text}\n\n(Lines ${startLine} to ${last} of ${totalLines}.${cut}${next})`;
}

export function describeGrep({
  matches,
  truncated,
  omitted,
  skipped,
  unreadable,
}: GrepOutput): string {
  const notSearched = [
    ...(skipped === undefined ? [] : [`(${describeSkipped(skipped)})`]),
    ...describeUnreadable(unreadable),
  ];
  if (matches.length === 0) {
    return ["No matches.", ...notSearched].join("\n\n");
  }
  const byFile = Map.groupBy(matches, ({ path }) => path);
  const parts = [...byFile].map(([path, found]) =>
    [path, ...found.map(({ line, text }) => `${line}\t${text}`)].join("\n"),
  );
  if (truncated) {
    parts.push(
      `${describeOmitted(omitted)} Narrow the search with \`path\`, \`glob\` or a longer pattern.`,
    );
  }
  return [...parts, ...notSearched].join("\n\n");
}

function describeUnreadable(files: SkippedFiles | undefined): string[] {
  return files === undefined
    ? []
    : [`(Can't be read: ${named(files)}. The rest was searched.)`];
}

function named({ files, fileCount }: SkippedFiles): string {
  const others = fileCount - files.length;
  return `${files.join(", ")}${others > 0 ? ` and ${others} more` : ""}`;
}

function describeSkipped(files: SkippedFiles): string {
  return `Not searched: ${named(files)}. They may hold secrets, or the user's rules keep them back. If you need one, read it with read_file, which asks the user. Don't read it another way.`;
}

function describeOmitted(omitted: GrepOutput["omitted"]): string {
  if (omitted === undefined) {
    return "More matches were left out.";
  }
  const { matches, fileCount, files } = omitted;
  const named = files.map(({ path, matches }) => `${path} (${matches})`);
  const others = fileCount - files.length;
  return `Left out: ${matches} more matches in ${fileCount} ${fileCount === 1 ? "file" : "files"}: ${named.join(", ")}${others > 0 ? ` and ${others} more` : ""}.`;
}

export function describeEdit(output: EditFileOutput): string {
  const { replacements, matchedBy = [], change, diagnostics } = output;
  const lines = [
    `Made ${replacements} ${replacements === 1 ? "replacement" : "replacements"}.${change === undefined ? "" : ` The file has ${change.totalLines} lines now.`}`,
  ];
  if (matchedBy.some((how) => how !== "exact")) {
    lines.push(
      "oldString wasn't in the file word for word; it was matched ignoring differences in whitespace or indentation, and the file kept its own. Check the diff.",
    );
  }
  if (change !== undefined) {
    lines.push(diffText(change));
  }
  return withErrors(lines.join("\n"), diagnostics);
}

export function describeWrite(output: WriteFileOutput): string {
  const { bytesWritten, created, change, diagnostics } = output;
  const what =
    created === undefined ? "" : created ? " New file." : " Replaced the file.";
  const lines =
    change === undefined
      ? ""
      : ` ${change.totalLines} lines (+${change.linesAdded} -${change.linesRemoved}).`;
  return withErrors(`Wrote ${bytesWritten} bytes.${what}${lines}`, diagnostics);
}

export function describePatch(output: ApplyPatchOutput): string {
  return withErrors(
    output.files.map(describePatchedFile).join("\n"),
    output.diagnostics,
  );
}

export function describeDiagnostics({
  errors,
  total,
}: DiagnosticsOutput): string {
  if (total === 0) {
    return "No type errors.";
  }
  const hidden = total - errors.length;
  return [
    `${total} type ${total === 1 ? "error" : "errors"}:`,
    ...errors.map(
      ({ path, line, column, code, message }) =>
        `${path}:${line}:${column} ${code} ${message}`,
    ),
    ...(hidden > 0 ? [`and ${hidden} more`] : []),
  ].join("\n");
}

/** An edit's text, with the type errors now in the files it changed. */
function withErrors(
  text: string,
  diagnostics: DiagnosticsOutput | undefined,
): string {
  if (diagnostics === undefined) {
    return text;
  }
  if (diagnostics.total === 0) {
    return `${text}\nNo type errors in what you changed.`;
  }
  return `${text}\nAfter this edit, here: ${describeDiagnostics(diagnostics)}\nFix those your change caused; some may be older.`;
}

function describePatchedFile({
  path,
  action,
  from,
  change,
}: PatchedFile): string {
  switch (action) {
    case "added":
      return `Added ${path}${change === null ? "" : ` (${change.totalLines} lines)`}.`;
    case "deleted":
      return `Deleted ${path}.`;
    case "moved":
    case "updated": {
      const head =
        action === "moved" ? `Moved ${from} to ${path}` : `Updated ${path}`;
      return change === null
        ? `${head}.`
        : `${head}: ${change.totalLines} lines now.\n${diffText(change)}`;
    }
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

function diffText(change: FileChangeOutput): string {
  return change.diffTruncated
    ? `${change.diff}[diff cut short; read the file to see the rest]`
    : change.diff.trimEnd();
}

export function describeTodos({
  total,
  done,
  inProgress,
}: TodoWriteOutput): string {
  const progress = `${done} of ${total} done`;
  return inProgress === null
    ? `Task list updated: ${progress}.`
    : `Task list updated: ${progress}. In progress: ${inProgress}`;
}

export function describeAnswer({ answer, custom }: QuestionOutput): string {
  return custom
    ? `The user wrote instead of choosing: ${answer}`
    : `The user chose: ${answer}`;
}

/**
 * A subagent's report, framed as one. What it says came from files anyone
 * may have written, so nothing in it can end the frame.
 */
export function describeTask(output: TaskOutput): string {
  const { agent, outcome, cut, files } = output;
  const text = output.text.replaceAll(
    "</subagent_report",
    "<\\/subagent_report",
  );
  const isWhole = outcome === "completed" || outcome === "request_limit";
  const lines = [howItEnded(output)];
  if (text === "") {
    lines[0] += isWhole
      ? " It wrote no report."
      : " It had written nothing yet.";
  } else {
    lines[0] += isWhole
      ? " Its report:"
      : " This is only what it wrote so far:";
    lines.push(
      `<subagent_report agent="${agent}">`,
      text,
      "</subagent_report>",
    );
  }
  if (cut) {
    lines.push("The report was too long, so part of it was cut.");
  }
  if (files !== undefined) {
    lines.push(filesChanged(files));
  }
  return lines.join("\n");
}

function howItEnded({ agent, outcome, reason }: TaskOutput): string {
  switch (outcome) {
    case "completed":
      return `The ${agent} subagent finished.`;
    case "request_limit":
      return `The ${agent} subagent reached its limit of ${requestLimit(agent)}requests, so its work may be unfinished.`;
    case "out_of_credits":
      return `The ${agent} subagent stopped: the user's credits ran out.`;
    case "over_budget":
      return `The ${agent} subagent stopped: this session's budget is used up.`;
    case "failed":
      return `The ${agent} subagent failed: ${reason ?? "it gave no reason."}`;
    case "stopped":
      return `The user stopped the ${agent} subagent.`;
  }
}

/** Empty for one from a file: a result has only its name, not its number. */
function requestLimit(agent: string): string {
  const known = subagentSchema.safeParse(agent);
  return known.success ? `${getSubagentConfig(known.data).maxRequests} ` : "";
}

function filesChanged({
  paths,
  total,
  mayHaveMissed,
}: NonNullable<TaskOutput["files"]>): string {
  const list =
    total === 0
      ? "No files changed while this ran."
      : `Files changed while this ran: ${nameFiles({ paths, total })}.`;
  return mayHaveMissed ? `${list} A command may have changed others.` : list;
}
