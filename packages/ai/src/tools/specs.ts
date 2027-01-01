import { z } from "zod";
import {
  APPLY_PATCH_DESCRIPTION,
  describeAnswer,
  describeDiagnostics,
  describeEdit,
  describeGrep,
  describePatch,
  describeRead,
  describeTask,
  describeTodos,
  describeWrite,
} from "./model-output";

// read_file ------------------------------------------------------------------

export const readFileInput = z.object({
  path: z
    .string()
    .min(1)
    .describe(
      "Path to the file, relative to the workspace root or absolute. Must resolve inside the workspace.",
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      "How many lines to skip before the first one: to start at line 245, pass 244.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "Maximum number of lines to read from `offset`. Defaults to 120. Output is also capped at 6 KB; pass a larger `limit` together with `offset` if you need more.",
    ),
});

export const readFileOutput = z.object({
  /** As in the file. The model gets it with line numbers. */
  content: z.string(),
  totalLines: z.number().int().min(0),
  truncated: z.boolean(),
  /** From 1. Outputs from before line numbers don't have it. */
  startLine: z.number().int().min(1).optional(),
  /** `content` is only the start of one line. */
  lineCut: z.boolean().optional(),
  /** Some characters are lost in `content`, so no tool changes the file. */
  notUtf8: z.boolean().optional(),
});

export type ReadFileInput = z.infer<typeof readFileInput>;
export type ReadFileOutput = z.infer<typeof readFileOutput>;

// write_file -----------------------------------------------------------------

export const writeFileInput = z.object({
  path: z
    .string()
    .min(1)
    .describe(
      "Path to the file, relative to the workspace root or absolute. Must resolve inside the workspace. Parent directories are created automatically.",
    ),
  content: z
    .string()
    .describe("Full file contents to write. Overwrites any existing file."),
});

/** The type errors found in the Workspace: the first 20, and how many. */
export const diagnosticsReport = z.object({
  errors: z.array(
    z.object({
      /** From the workspace root. */
      path: z.string(),
      line: z.number().int(),
      column: z.number().int(),
      code: z.string(),
      message: z.string(),
    }),
  ),
  total: z.number().int().min(0),
});

/**
 * What a tool changed in one file. Optional in outputs: Sessions from before
 * it was added have outputs without it, and are still loaded.
 */
export const fileChange = z.object({
  /** Unified diff; line ending changes left out. */
  diff: z.string(),
  linesAdded: z.number().int().min(0),
  linesRemoved: z.number().int().min(0),
  /** Lines of the file after the change. */
  totalLines: z.number().int().min(0),
  diffTruncated: z.boolean(),
});

export type FileChangeOutput = z.infer<typeof fileChange>;

export const writeFileOutput = z.object({
  bytesWritten: z.number().int().min(0),
  /** Whether the file is new. */
  created: z.boolean().optional(),
  change: fileChange.optional(),
  /** Type errors in the changed files; absent if they weren't checked. */
  diagnostics: diagnosticsReport.optional(),
});

export type WriteFileInput = z.infer<typeof writeFileInput>;
export type WriteFileOutput = z.infer<typeof writeFileOutput>;

// delete_file ----------------------------------------------------------------

export const deleteFileInput = z.object({
  path: z
    .string()
    .min(1)
    .describe(
      "Path to the file to delete, relative to the workspace root or absolute. Must resolve inside the workspace.",
    ),
});

export const deleteFileOutput = z.object({
  deleted: z.literal(true),
});

export type DeleteFileInput = z.infer<typeof deleteFileInput>;
export type DeleteFileOutput = z.infer<typeof deleteFileOutput>;

// edit_file ------------------------------------------------------------------

const oldStringField = z
  .string()
  .min(1)
  .describe(
    "Text to replace, copied from the file. Must be unique in the file unless `replaceAll` is true. Include a line or two around the change to make it unique.",
  );
const newStringField = z.string().describe("Text to replace `oldString` with.");
const replaceAllField = z
  .boolean()
  .optional()
  .describe(
    "If true, replace every occurrence of `oldString`. Defaults to false.",
  );

export const editFileInput = z.object({
  path: z
    .string()
    .min(1)
    .describe("Path to the file to edit. Must resolve inside the workspace."),
  oldString: oldStringField,
  newString: newStringField,
  replaceAll: replaceAllField,
});

/** How each edit's `oldString` was found. */
export const matchedBy = z.enum([
  "exact",
  "line-trimmed",
  "whitespace-normalized",
  "indentation-flexible",
  "anchor",
]);

export const editFileOutput = z.object({
  replacements: z.number().int().min(0),
  /** For each edit, in order. */
  matchedBy: z.array(matchedBy).optional(),
  change: fileChange.optional(),
  /** Type errors in the changed files; absent if they weren't checked. */
  diagnostics: diagnosticsReport.optional(),
});

export type EditFileInput = z.infer<typeof editFileInput>;
export type EditFileOutput = z.infer<typeof editFileOutput>;

// multi_edit -----------------------------------------------------------------

export const multiEditInput = z.object({
  path: z
    .string()
    .min(1)
    .describe("Path to the file to edit. Must resolve inside the workspace."),
  edits: z
    .array(
      z.object({
        oldString: oldStringField,
        newString: newStringField,
        replaceAll: replaceAllField,
      }),
    )
    .min(1)
    .describe(
      "Edits in order; each applies to the file as the ones before left it. All are made, or none.",
    ),
});

export type MultiEditInput = z.infer<typeof multiEditInput>;

// apply_patch ----------------------------------------------------------------

export const applyPatchInput = z.object({
  patch: z
    .string()
    .min(1)
    .describe(
      "The whole patch, from `*** Begin Patch` to `*** End Patch`. Paths are relative to the workspace root.",
    ),
});

export const patchedFile = z.object({
  /** From the workspace root; where the file is now, if it moved. */
  path: z.string(),
  action: z.enum(["added", "updated", "deleted", "moved"]),
  /** Where a moved file was. */
  from: z.string().optional(),
  /** Null for a deleted file. */
  change: fileChange.nullable(),
});

export const applyPatchOutput = z.object({
  files: z.array(patchedFile),
  /** Type errors in the changed files; absent if they weren't checked. */
  diagnostics: diagnosticsReport.optional(),
});

export type ApplyPatchInput = z.infer<typeof applyPatchInput>;
export type ApplyPatchOutput = z.infer<typeof applyPatchOutput>;
export type PatchedFile = z.infer<typeof patchedFile>;

// list_directory -------------------------------------------------------------

/** Files that a search left out. */
const skippedFiles = z.object({
  /** The first of them. */
  files: z.array(z.string()),
  fileCount: z.number().int(),
});
export type SkippedFiles = z.infer<typeof skippedFiles>;

export const listDirectoryInput = z.object({
  path: z
    .string()
    .min(1)
    .describe(
      "Directory path, relative to the workspace root or absolute. Must resolve inside the workspace.",
    ),
  recursive: z
    .boolean()
    .optional()
    .describe(
      "If true, walk the directory tree. Capped at 1000 entries. Defaults to false.",
    ),
});

export const directoryEntry = z.object({
  name: z.string(),
  type: z.enum(["file", "directory", "symlink", "other"]),
  size: z.number().int().min(0).optional(),
});

export const listDirectoryOutput = z.object({
  entries: z.array(directoryEntry),
  truncated: z.boolean(),
  /** Folders whose content the system refuses to show. */
  unreadable: skippedFiles.optional(),
});

export type ListDirectoryInput = z.infer<typeof listDirectoryInput>;
export type ListDirectoryOutput = z.infer<typeof listDirectoryOutput>;

// glob -----------------------------------------------------------------------

export const globInput = z.object({
  pattern: z
    .string()
    .min(1)
    .describe(
      'Glob pattern to match file paths, e.g. "**/*.tsx", "apps/server/**/*.ts", or "package.json".',
    ),
  path: z
    .string()
    .optional()
    .describe(
      "Directory to search in. Relative to workspace root or absolute. Defaults to the workspace root.",
    ),
});

export const globOutput = z.object({
  paths: z.array(z.string()),
  truncated: z.boolean(),
  /** Folders that the system refuses to show. */
  unreadable: skippedFiles.optional(),
});

export type GlobInput = z.infer<typeof globInput>;
export type GlobOutput = z.infer<typeof globOutput>;

// grep -----------------------------------------------------------------------

export const grepInput = z.object({
  pattern: z
    .string()
    .min(1)
    .describe("Regular expression to search for. Uses ripgrep regex syntax."),
  path: z
    .string()
    .optional()
    .describe(
      "File or directory to search in. Relative to workspace root or absolute. Defaults to the workspace root.",
    ),
  glob: z
    .string()
    .optional()
    .describe('Glob filter applied to file paths, e.g. "*.ts" or "**/*.tsx".'),
  caseInsensitive: z
    .boolean()
    .optional()
    .describe("Case-insensitive search. Defaults to false."),
});

export const grepMatch = z.object({
  path: z.string(),
  line: z.number().int().min(1),
  text: z.string(),
});

export const grepOutput = z.object({
  matches: z.array(grepMatch),
  truncated: z.boolean(),
  /** Matches found but left out. Older outputs only say `truncated`. */
  omitted: z
    .object({
      matches: z.number().int(),
      fileCount: z.number().int(),
      /** The files with the most of them. */
      files: z.array(z.object({ path: z.string(), matches: z.number().int() })),
    })
    .optional(),
  /**
   * Files not searched, because they may hold secrets or by the user's
   * rules. Says nothing about whether they match.
   */
  skipped: skippedFiles.optional(),
  /** Files and folders that the system refuses to show. */
  unreadable: skippedFiles.optional(),
});

export type GrepInput = z.infer<typeof grepInput>;
export type GrepOutput = z.infer<typeof grepOutput>;

// git_status -----------------------------------------------------------------

export const gitStatusInput = z.object({}).default({});

export const gitStatusOutput = z.object({
  branch: z.string(),
  clean: z.boolean(),
  changed: z.array(z.string()),
  staged: z.array(z.string()),
  unstaged: z.array(z.string()),
  untracked: z.array(z.string()),
});

export type GitStatusInput = z.infer<typeof gitStatusInput>;
export type GitStatusOutput = z.infer<typeof gitStatusOutput>;

// git_diff -------------------------------------------------------------------

export const gitDiffInput = z
  .object({
    path: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Optional file or directory path to scope the diff. Relative to workspace root or absolute. Must resolve inside the workspace.",
      ),
    staged: z
      .boolean()
      .optional()
      .describe(
        "If true, inspect staged changes. Defaults to false for unstaged/working tree changes.",
      ),
  })
  .default({});

export const gitDiffOutput = z.object({
  diff: z.string(),
  truncated: z.boolean(),
  /** Files that changed, but aren't in the diff. */
  skipped: skippedFiles.optional(),
});

export type GitDiffInput = z.infer<typeof gitDiffInput>;
export type GitDiffOutput = z.infer<typeof gitDiffOutput>;

// diagnostics ----------------------------------------------------------------

export const diagnosticsInput = z.object({
  path: z
    .string()
    .min(1)
    .optional()
    .describe(
      "A file, or a folder for the whole TypeScript project it is in. Defaults to the workspace root.",
    ),
});

export type DiagnosticsInput = z.infer<typeof diagnosticsInput>;
export type DiagnosticsOutput = z.infer<typeof diagnosticsReport>;

// git_commit and git_push (ADR-0017) ----------------------------------------

export const gitCommitInput = z.object({
  message: z.string().min(1).describe("The commit message."),
  files: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe(
      "Files to stage before committing, relative to the workspace root. Without `files` or `all`, what is already staged is committed.",
    ),
  all: z
    .boolean()
    .optional()
    .describe(
      "Stage the changes to every tracked file first, as `git commit -a`.",
    ),
});

export const gitPushInput = z.object({
  remote: z
    .string()
    .min(1)
    .describe("A remote of the repository, such as origin."),
  branch: z
    .string()
    .min(1)
    .describe("The local branch to push, to the branch of that name."),
  setUpstream: z
    .boolean()
    .optional()
    .describe("Make the remote branch the upstream, as `git push -u`."),
});

export const gitRunOutput = z.object({
  /** Whether the commit was made, or the push went through. */
  done: z.boolean(),
  /** The new commit, after a commit. */
  commit: z.string().nullable(),
  /** What git and the project's hooks printed. */
  output: z.string(),
  truncated: z.boolean(),
});

export type GitCommitInput = z.infer<typeof gitCommitInput>;
export type GitPushInput = z.infer<typeof gitPushInput>;
export type GitRunOutput = z.infer<typeof gitRunOutput>;

// bash -----------------------------------------------------------------------

export const bashInput = z.object({
  command: z
    .string()
    .min(1)
    .describe(
      "Shell command to run via `bash -c`. Executed with the workspace as the working directory.",
    ),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .max(300_000)
    .optional()
    .describe(
      "Hard timeout in milliseconds. Defaults to 60000. Maximum 300000.",
    ),
  outsideSandbox: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Only after the sandbox stopped this command: why it must run outside. The user is always asked.",
    ),
  runInBackground: z
    .boolean()
    .optional()
    .describe(
      "Leave the command running and return at once with a `backgroundId`. For what doesn't end by itself, such as a dev server. Has no timeout.",
    ),
});

export const bashOutput = z.object({
  stdout: z.string(),
  stderr: z.string(),
  /** Null for a command left running in the background. */
  exitCode: z.number().int().nullable(),
  truncated: z.boolean(),
  timedOut: z.boolean(),
  /** The user stopped it. The output is what it printed up to then. */
  stopped: z.boolean().optional(),
  /** What `bash_output` reads a command left running by. */
  backgroundId: z.string().optional(),
  /**
   * Variables newcode kept from a command that seems to have failed for lack
   * of them. Empty if it isn't clear which.
   */
  missingEnv: z.array(z.string()).optional(),
});

export type BashInput = z.infer<typeof bashInput>;
export type BashOutput = z.infer<typeof bashOutput>;

// bash_output ----------------------------------------------------------------

export const bashOutputInput = z.object({
  id: z.string().min(1).describe("The `backgroundId` that bash returned."),
  waitMs: z
    .number()
    .int()
    .min(0)
    .max(60_000)
    .optional()
    .describe(
      "If there is nothing new, wait up to this long for output or for the command to end. Defaults to 0.",
    ),
  stop: z.boolean().optional().describe("Stop the command."),
});

export const bashOutputOutput = z.object({
  /** Stdout and stderr since the last read, as they came. */
  output: z.string(),
  running: z.boolean(),
  /** Null while it runs. */
  exitCode: z.number().int().nullable(),
  /** Whether older output was dropped. */
  truncated: z.boolean(),
});

export type BashOutputInput = z.infer<typeof bashOutputInput>;
export type BashOutputOutput = z.infer<typeof bashOutputOutput>;

// todo_write -----------------------------------------------------------------

export const todoStatus = z.enum(["pending", "in_progress", "done"]);

export const todoItem = z.object({
  content: z
    .string()
    .trim()
    .min(1)
    .describe("The step, in a few words: what will be true once it is done."),
  status: todoStatus,
});

export const todoWriteInput = z.object({
  todos: z
    .array(todoItem)
    .max(30)
    .describe(
      "The whole list, in order. It replaces the last one: leave nothing out.",
    ),
});

export const todoWriteOutput = z.object({
  total: z.number().int().min(0),
  done: z.number().int().min(0),
  /** The step in progress; the first, if the model marked several. */
  inProgress: z.string().nullable(),
});

export type TodoItem = z.infer<typeof todoItem>;
export type TodoWriteInput = z.infer<typeof todoWriteInput>;
export type TodoWriteOutput = z.infer<typeof todoWriteOutput>;

// question -------------------------------------------------------------------

export const questionInput = z.object({
  question: z
    .string()
    .trim()
    .min(1)
    .describe("One question, as you would ask it in a sentence."),
  options: z
    .array(
      z.object({
        label: z.string().trim().min(1).describe("The answer, in a few words."),
        description: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("What choosing it means, in one line."),
      }),
    )
    .min(2)
    .max(5)
    .describe("2 to 5 answers. Put the one you recommend first."),
});

export const questionOutput = z.object({
  answer: z.string(),
  /** Whether the user wrote the answer instead of choosing an option. */
  custom: z.boolean(),
});

export type QuestionInput = z.infer<typeof questionInput>;
export type QuestionOutput = z.infer<typeof questionOutput>;

// task -----------------------------------------------------------------------

/**
 * Any name for the agent: a stored call can name one that a newer newcode or
 * a file had, which mustn't keep the Session from opening. What a model may
 * name is in the tool it is given (`taskTool`).
 */
export const taskInput = z.object({
  agent: z.string(),
  description: z
    .string()
    .min(1)
    .describe("3 to 8 words naming the work, shown to the user."),
  prompt: z
    .string()
    .min(1)
    .describe(
      "The complete brief: the goal, what is already known, the paths that matter, and what to report back.",
    ),
});

/** How a subagent ended, as newcode saw it: never read from its text. */
export const taskOutcomeSchema = z.enum([
  "completed",
  "request_limit",
  "out_of_credits",
  "over_budget",
  "failed",
  "stopped",
]);

export const taskOutput = z.object({
  /** Any name, as in {@link taskInput}. */
  agent: z.string(),
  outcome: taskOutcomeSchema,
  /** What went wrong, for `failed`. */
  reason: z.string().optional(),
  /** Its report, or what it had written when it ended early. */
  text: z.string(),
  /** Whether part of the text was left out. */
  cut: z.boolean(),
  /** The child session, which the user can open. */
  sessionId: z.string().min(1),
  /** For an agent that could change files: what changed meanwhile. */
  files: z
    .object({
      paths: z.array(z.string()),
      /** More than `paths` when the list was cut. */
      total: z.number().int().nonnegative(),
      mayHaveMissed: z.boolean(),
    })
    .optional(),
});

export type TaskInput = z.infer<typeof taskInput>;
export type TaskOutcome = z.infer<typeof taskOutcomeSchema>;
export type TaskOutput = z.infer<typeof taskOutput>;

export const toolSpecs = {
  read_file: {
    description:
      "Read a text file inside the workspace. Each line comes after its line number and a tab, which aren't part of the file: leave them out of edits. Defaults are intentionally small for token safety; use `offset` and `limit` to page through larger files.",
    inputSchema: readFileInput,
    outputSchema: readFileOutput,
    toModelOutput: describeRead,
  },
  write_file: {
    description:
      "Write a file inside the workspace, creating parent directories if needed. Overwrites existing files. Prefer `edit_file` for small changes to large files.",
    inputSchema: writeFileInput,
    outputSchema: writeFileOutput,
    toModelOutput: describeWrite,
  },
  delete_file: {
    description:
      "Delete a file inside the workspace. This only removes files or symlinks; it does not remove directories.",
    inputSchema: deleteFileInput,
    outputSchema: deleteFileOutput,
  },
  edit_file: {
    description:
      "Replace text in a file inside the workspace. Read the file first in this session: an edit to a file you haven't read, or that changed since you read it, is refused. `oldString` should be copied from the file; small differences in whitespace, indentation and line endings are tolerated, and the file keeps its own. Errors if `oldString` isn't found, or is found more than once and `replaceAll` is false; the error gives the lines to retry with. Returns a diff of the change.",
    inputSchema: editFileInput,
    outputSchema: editFileOutput,
    toModelOutput: describeEdit,
  },
  multi_edit: {
    description:
      "Make several edits to one file at once, as edit_file does each: in order, and all of them or none. Prefer it to several edit_file calls on the same file.",
    inputSchema: multiEditInput,
    outputSchema: editFileOutput,
    toModelOutput: describeEdit,
  },
  apply_patch: {
    description: APPLY_PATCH_DESCRIPTION,
    inputSchema: applyPatchInput,
    outputSchema: applyPatchOutput,
    toModelOutput: describePatch,
  },
  list_directory: {
    description:
      "List the contents of a directory inside the workspace. Use `recursive: true` for a tree walk (capped at 1000 entries).",
    inputSchema: listDirectoryInput,
    outputSchema: listDirectoryOutput,
  },
  glob: {
    description:
      'Find files inside the workspace by glob pattern using ripgrep file discovery when available, with a Bun glob fallback. Prefer this for file discovery over repeated list_directory calls. Returns workspace-relative paths when possible (capped). Examples: "**/*.tsx", "apps/server/**/*.ts", "package.json".',
    inputSchema: globInput,
    outputSchema: globOutput,
  },
  grep: {
    description:
      "Search for a regex pattern across files inside the workspace. Returns matched lines with their line numbers, by file. Long lines are cut, and a wide search is cut at about 4,000 tokens and says what was left out: narrow it with `path` and `glob`. Files that may hold secrets, such as .env, are skipped and named.",
    inputSchema: grepInput,
    outputSchema: grepOutput,
    toModelOutput: describeGrep,
  },
  git_status: {
    description:
      "Inspect the git worktree status from the workspace root. Read-only. Returns branch, clean/dirty state, and changed/staged/unstaged/untracked workspace-relative paths.",
    inputSchema: gitStatusInput,
    outputSchema: gitStatusOutput,
  },
  git_diff: {
    description:
      "Inspect git diff text from the workspace root. Read-only. Defaults to unstaged working tree changes; pass staged: true for staged changes. Output is capped for token safety. Files that may hold secrets, such as .env, are left out and named in `skipped`; pass one as `path` to ask the user for its diff.",
    inputSchema: gitDiffInput,
    outputSchema: gitDiffOutput,
  },
  git_commit: {
    description:
      "Commit in the workspace's git repository, as `git commit -m`. Use this rather than bash to commit: it can sign commits, which bash in the sandbox can't. The project's hooks run as usual, and a failing hook stops the commit. It never amends.",
    inputSchema: gitCommitInput,
    outputSchema: gitRunOutput,
  },
  git_push: {
    description:
      "Push a local branch to the branch of the same name on a remote, as `git push`. Use this rather than bash to push: it can use the user's SSH key, which bash in the sandbox can't. The project's hooks run as usual. It never forces.",
    inputSchema: gitPushInput,
    outputSchema: gitRunOutput,
  },
  diagnostics: {
    description:
      "Type check a TypeScript file or project. Edits already report the errors in the files they change; use this to find what a change broke in others.",
    inputSchema: diagnosticsInput,
    outputSchema: diagnosticsReport,
    toModelOutput: describeDiagnostics,
  },
  bash_output: {
    description:
      "Read what a command started with bash's `runInBackground` has printed since the last read, and whether it still runs; or stop it.",
    inputSchema: bashOutputInput,
    outputSchema: bashOutputOutput,
  },
  todo_write: {
    description:
      "Keep a task list the user sees above the prompt. Use it for work of 3 or more steps, or when the user asks for several things: write the list before you start, mark a step in_progress just before you work on it, and done as soon as it is finished. Send the whole list each time; it replaces the last one. Keep one step in_progress at a time. Skip it for a quick change.",
    inputSchema: todoWriteInput,
    outputSchema: todoWriteOutput,
    toModelOutput: describeTodos,
  },
  question: {
    description:
      "Ask the user a multiple-choice question, and wait for the answer. Use it when the request can mean different things and a wrong guess would waste work: which approach, which behaviour, which of several files. The user can also write an answer of their own. Don't ask what reading the code can tell you, and don't ask whether to go on: go on.",
    inputSchema: questionInput,
    outputSchema: questionOutput,
    toModelOutput: describeAnswer,
  },
  task: {
    description:
      "Give a self-contained piece of work to a subagent. It works in a session of its own, so this conversation gets only its report. `explore` reads and searches, fast and cheap: use it first when the answer is spread over files you don't know yet, and not for a single fact that one search finds. `general` can also edit files and run commands: use it, in build mode only, for a separate piece of work whose details you don't need here. A subagent sees the project's instructions but nothing of this conversation, so make `prompt` a complete brief. Explores called next to each other in one step run at the same time. Any other call waits until they are done, so put it before them.",
    inputSchema: taskInput,
    outputSchema: taskOutput,
    toModelOutput: describeTask,
  },
  bash: {
    description:
      "Run a shell command via `bash -c` from the workspace root. Of long output you get the start and the end, and the path of a file with all of it. Where newcode has a sandbox, the command can write only to the workspace, temporary folders and a cache; can't read secrets such as .env files, keys or ~/.ssh; and can't reach local sockets (Docker, ssh-agent) or other apps. The network is open. Commit and push with git_commit and git_push. If the sandbox stops something else the task needs, run it again with `outsideSandbox`; there, name programs of the project such as `.venv/bin/python` by their path. Start servers and watchers with `runInBackground`, never with `&`.",
    inputSchema: bashInput,
    outputSchema: bashOutput,
    // Cache breakpoint placed on the last tool in the set. Anthropic caches
    // the system prompt + all tool schemas before this annotation.
    providerOptions: {
      anthropic: { cacheControl: { type: "ephemeral" } },
    },
  },
} as const;

export type ToolName = keyof typeof toolSpecs;

export function isToolName(name: string): name is ToolName {
  return Object.hasOwn(toolSpecs, name);
}

export const toolNames = Object.keys(toolSpecs).filter(isToolName);

export const toolNameSchema = z.custom<ToolName>(
  (name) => typeof name === "string" && isToolName(name),
  { error: "There is no such tool." },
);
