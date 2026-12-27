import {
  readFile as fsReadFile,
  lstat,
  mkdir,
  readdir,
  stat,
  unlink,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import { describeChange } from "../edits/file-diff";
import { createSecretCheck } from "../sandbox/hidden-files";
import { resolveWithinWorkspace } from "../workspace";
import { assertSeen } from "./assert-seen";
import type { ToolOptions } from "./definition";
import { assertNoLineNumbers, displayPath } from "./edit-tools";
import { changeFile, replaceFile } from "./file-writes";
import { readPage } from "./read-page";
import { ripgrepPath } from "./ripgrep";
import type {
  DeleteFileInput,
  DeleteFileOutput,
  GitDiffInput,
  GitDiffOutput,
  GitStatusInput,
  GitStatusOutput,
  GlobInput,
  GlobOutput,
  GrepInput,
  GrepOutput,
  ListDirectoryInput,
  ListDirectoryOutput,
  ReadFileInput,
  ReadFileOutput,
  SkippedFiles,
  WriteFileInput,
  WriteFileOutput,
} from "./specs";

// read_file ------------------------------------------------------------------

export async function readFile(
  workspaceRoot: string,
  input: ReadFileInput,
  { reads }: ToolOptions = {},
): Promise<ReadFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  const raw = await fsReadFile(abs, "utf8");
  // Part of a file counts: the edit itself has to match what is there.
  reads?.saw(realPathOf(abs), raw);

  return readPage(raw, input);
}

// write_file -----------------------------------------------------------------

export async function writeFile(
  workspaceRoot: string,
  input: WriteFileInput,
  { reads }: ToolOptions = {},
): Promise<WriteFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  await mkdir(path.dirname(abs), { recursive: true });
  const before = await changeFile(abs, async (realPath) => {
    const existing = await readTextOrNull(realPath);
    // Creating a file needs no read; replacing one does, as an edit does.
    if (existing !== null) {
      assertSeen(reads, [{ realPath, content: existing, file: input.path }]);
    }
    assertNoLineNumbers(input.content, existing, input.path);
    await replaceFile(realPath, input.content);
    reads?.saw(realPath, input.content);
    return existing;
  });
  return {
    bytesWritten: Buffer.byteLength(input.content, "utf8"),
    created: before === null,
    change: describeChange(
      displayPath(workspaceRoot, abs),
      before,
      input.content,
    ),
  };
}

/** A file's text before it is replaced; null if there was none. */
async function readTextOrNull(file: string): Promise<string | null> {
  try {
    return await fsReadFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

// delete_file ----------------------------------------------------------------

export async function deleteFile(
  workspaceRoot: string,
  input: DeleteFileInput,
  { reads }: ToolOptions = {},
): Promise<DeleteFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  return changeFile(abs, async (realPath) => {
    const target = await lstat(abs);

    if (target.isDirectory()) {
      throw new Error(
        `delete_file only removes files; ${input.path} is a directory`,
      );
    }

    // `abs`, not the real path: deleting a link leaves the file it names.
    await unlink(abs);
    reads?.forget(realPath);
    return { deleted: true };
  });
}

// list_directory -------------------------------------------------------------

const LIST_MAX_ENTRIES = 1000;

type ListEntry = ListDirectoryOutput["entries"][number];

export async function listDirectory(
  workspaceRoot: string,
  input: ListDirectoryInput,
): Promise<ListDirectoryOutput> {
  const root = resolveWithinWorkspace(workspaceRoot, input.path);
  const entries: ListEntry[] = [];
  let truncated = false;

  if (input.recursive) {
    const queue: string[] = [root];
    while (queue.length > 0 && entries.length < LIST_MAX_ENTRIES) {
      const dir = queue.shift();
      if (dir === undefined) {
        break;
      }
      const dirents = await readdir(dir, { withFileTypes: true });
      for (const dirent of dirents) {
        if (entries.length >= LIST_MAX_ENTRIES) {
          truncated = true;
          break;
        }
        const full = path.join(dir, dirent.name);
        const entry = await toListEntry(full, dirent.name, root);
        entries.push(entry);
        if (entry.type === "directory") {
          queue.push(full);
        }
      }
    }
    if (queue.length > 0) {
      truncated = true;
    }
  } else {
    const dirents = await readdir(root, { withFileTypes: true });
    for (const dirent of dirents) {
      if (entries.length >= LIST_MAX_ENTRIES) {
        truncated = true;
        break;
      }
      const full = path.join(root, dirent.name);
      entries.push(await toListEntry(full, dirent.name, root));
    }
  }

  return { entries, truncated };
}

async function toListEntry(
  full: string,
  name: string,
  root: string,
): Promise<ListEntry> {
  const display = path.relative(root, full) || name;
  try {
    const s = await stat(full);
    if (s.isDirectory()) return { name: display, type: "directory" };
    if (s.isFile()) return { name: display, type: "file", size: s.size };
    if (s.isSymbolicLink()) return { name: display, type: "symlink" };
    return { name: display, type: "other" };
  } catch {
    return { name: display, type: "other" };
  }
}

// glob -----------------------------------------------------------------------

const GLOB_MAX_PATHS = 500;

export async function glob(
  workspaceRoot: string,
  input: GlobInput,
): Promise<GlobOutput> {
  const target = input.path
    ? resolveWithinWorkspace(workspaceRoot, input.path)
    : workspaceRoot;

  try {
    return await globWithRipgrep(workspaceRoot, target, input.pattern);
  } catch (err) {
    if (!isExecutableNotFoundError(err)) {
      throw err;
    }
    return globWithBun(workspaceRoot, target, input.pattern);
  }
}

async function globWithRipgrep(
  workspaceRoot: string,
  target: string,
  pattern: string,
): Promise<GlobOutput> {
  const args = ["--files", "--glob", pattern, "--", target];
  const proc = Bun.spawn([await ripgrepPath(), ...args], {
    cwd: workspaceRoot,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0 && exitCode !== 1) {
    throw new Error(stderr.trim() || `ripgrep exited with code ${exitCode}`);
  }

  const paths: string[] = [];
  let truncated = false;
  for (const raw of stdout.split("\n")) {
    if (!raw) continue;
    if (paths.length >= GLOB_MAX_PATHS) {
      truncated = true;
      break;
    }

    const resolved = resolveWithinWorkspace(workspaceRoot, raw);
    paths.push(toWorkspaceRelativePath(workspaceRoot, resolved));
  }

  return { paths: paths.sort(), truncated };
}

async function globWithBun(
  workspaceRoot: string,
  target: string,
  pattern: string,
): Promise<GlobOutput> {
  const scanner = new Bun.Glob(pattern).scan({
    cwd: target,
    onlyFiles: true,
    absolute: true,
  });
  const paths: string[] = [];
  let truncated = false;

  for await (const raw of scanner) {
    if (paths.length >= GLOB_MAX_PATHS) {
      truncated = true;
      break;
    }

    const resolved = resolveWithinWorkspace(workspaceRoot, raw);
    paths.push(toWorkspaceRelativePath(workspaceRoot, resolved));
  }

  return { paths: paths.sort(), truncated };
}

function isExecutableNotFoundError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = "code" in err ? err.code : undefined;
  return code === "ENOENT" || err.message.includes("Executable not found");
}

function toWorkspaceRelativePath(
  workspaceRoot: string,
  fullPath: string,
): string {
  const relative = path.relative(workspaceRoot, fullPath);
  return relative || ".";
}

// grep -----------------------------------------------------------------------

/** Matches of one file, so that none fills the output. */
const GREP_MAX_PER_FILE = 50;
/** In all, about 4,000 tokens: the output stays in the conversation. */
const GREP_MAX_CHARS = 16_000;
const GREP_MAX_LINE_CHARS = 200;
/** Files named among those whose matches are left out. */
const GREP_NAMED_FILES = 10;

export async function grep(
  workspaceRoot: string,
  input: GrepInput,
  { isKeptBack = secretsOf(workspaceRoot) }: ToolOptions = {},
): Promise<GrepOutput> {
  const target = input.path
    ? resolveWithinWorkspace(workspaceRoot, input.path)
    : workspaceRoot;

  // A search starts at a link's target, but follows no link on the way.
  const realTarget = realPathOf(target);
  function isSkipped(file: string): boolean {
    const real = path.join(realTarget, path.relative(target, file));
    return isKeptBack(file) || isKeptBack(real);
  }
  const scope = [
    "--no-follow",
    ...(input.glob ? ["--glob", input.glob] : []),
    "--null",
  ];
  const args = [
    ...scope,
    "--line-number",
    "--column",
    "--no-heading",
    // Left out by default when the target is a single file.
    "--with-filename",
    "--color=never",
  ];
  if (input.caseInsensitive) args.push("--ignore-case");
  args.push("--", input.pattern, target);

  const rg = await ripgrepPath();
  const proc = Bun.spawn([rg, ...args], {
    cwd: workspaceRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  // Every file that is searched, not only those that match: to name one only
  // when it matches would tell what is in it.
  const listing = Bun.spawn([rg, "--files", ...scope, "--", target], {
    cwd: workspaceRoot,
    stdout: "pipe",
    stderr: "ignore",
  });
  const skipped: string[] = [];
  async function list() {
    for await (const file of partsOf(listing.stdout, "\0")) {
      if (file !== "" && isSkipped(file)) {
        skipped.push(displayPath(workspaceRoot, file));
      }
    }
  }

  const matches: GrepOutput["matches"] = [];
  const perFile = new Map<string, number>();
  const leftOut = new Map<string, number>();
  let size = 0;
  /** Counts every match, but keeps only what is given. */
  async function collect() {
    for await (const raw of partsOf(proc.stdout, "\n")) {
      const match = parseRgLine(raw, workspaceRoot);
      if (
        match === null ||
        isSkipped(path.resolve(workspaceRoot, match.path))
      ) {
        continue;
      }
      const count = (perFile.get(match.path) ?? 0) + 1;
      perFile.set(match.path, count);
      const added =
        match.text.length + 8 + (count === 1 ? match.path.length : 0);
      if (count > GREP_MAX_PER_FILE || size + added > GREP_MAX_CHARS) {
        leftOut.set(match.path, (leftOut.get(match.path) ?? 0) + 1);
      } else {
        size += added;
        matches.push(match);
      }
    }
  }
  const [, stderr, exitCode] = await Promise.all([
    collect(),
    new Response(proc.stderr).text(),
    proc.exited,
    list(),
  ]);

  // ripgrep exits 1 when there are no matches — that's not an error.
  if (exitCode !== 0 && exitCode !== 1) {
    throw new Error(stderr.trim() || `ripgrep exited with code ${exitCode}`);
  }
  if (leftOut.size === 0) {
    return { matches, truncated: false, ...skippedOf(skipped) };
  }
  const files = [...leftOut]
    .map(([path, matches]) => ({ path, matches }))
    .sort((a, b) => b.matches - a.matches);
  return {
    matches,
    truncated: true,
    omitted: {
      matches: files.reduce((sum, file) => sum + file.matches, 0),
      fileCount: files.length,
      files: files.slice(0, GREP_NAMED_FILES),
    },
    ...skippedOf(skipped),
  };
}

const SKIPPED_NAMED_FILES = 10;

function skippedOf(files: readonly string[]): { skipped?: SkippedFiles } {
  return files.length === 0
    ? {}
    : {
        skipped: {
          files: [...files].sort().slice(0, SKIPPED_NAMED_FILES),
          fileCount: files.length,
        },
      };
}

/** What a tool leaves out when it wasn't told. */
function secretsOf(root: string): (file: string) => boolean {
  return createSecretCheck({ root, home: homedir(), ownDirs: [] });
}

/** Part by part, as a search can print far more than is kept. */
async function* partsOf(stream: ReadableStream<Uint8Array>, separator: string) {
  const decoder = new TextDecoder();
  let started: string[] = [];
  for await (const chunk of stream) {
    const [end = "", ...lines] = decoder
      .decode(chunk, { stream: true })
      .split(separator);
    started.push(end);
    for (const line of lines) {
      yield started.join("");
      started = [line];
    }
  }
  yield started.join("");
}

function parseRgLine(
  raw: string,
  workspaceRoot: string,
): GrepOutput["matches"][number] | null {
  // Format: "path\0line:column:text"
  const parsed = /^([^\0]+)\0(\d+):(\d+):(.*)$/s.exec(raw);
  const [, file, line, column, text] = parsed ?? [];
  if (
    file === undefined ||
    line === undefined ||
    column === undefined ||
    text === undefined
  ) {
    return null;
  }
  return {
    path: displayPath(workspaceRoot, file),
    line: Number(line),
    text: cutAround(text, Number(column) - 1),
  };
}

/** A long line's part around the match, which starts at `matchByte`. */
function cutAround(text: string, matchByte: number): string {
  if (text.length <= GREP_MAX_LINE_CHARS) {
    return text;
  }
  const match = Buffer.from(text).subarray(0, matchByte).toString().length;
  const from = Math.max(
    0,
    Math.min(
      match - GREP_MAX_LINE_CHARS / 4,
      text.length - GREP_MAX_LINE_CHARS,
    ),
  );
  const to = from + GREP_MAX_LINE_CHARS;
  return `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
}

// git_status -----------------------------------------------------------------

export async function gitStatus(
  workspaceRoot: string,
  _input: GitStatusInput,
): Promise<GitStatusOutput> {
  const status = await runGit(workspaceRoot, [
    "status",
    "--porcelain=v1",
    "-b",
  ]);
  const lines = status.stdout.split("\n").filter(Boolean);
  const branch =
    parseGitStatusBranch(lines[0]) || (await getGitBranch(workspaceRoot));
  const staged = new Set<string>();
  const unstaged = new Set<string>();
  const untracked = new Set<string>();

  for (const line of lines.slice(1)) {
    const parsed = parseGitPorcelainLine(line);
    if (!parsed) continue;

    if (parsed.indexStatus === "?" && parsed.worktreeStatus === "?") {
      untracked.add(parsed.path);
      continue;
    }

    if (parsed.indexStatus !== " ") staged.add(parsed.path);
    if (parsed.worktreeStatus !== " ") unstaged.add(parsed.path);
  }

  const changed = sortUnique([...staged, ...unstaged, ...untracked]);

  return {
    branch,
    clean: changed.length === 0,
    changed,
    staged: [...staged].sort(),
    unstaged: [...unstaged].sort(),
    untracked: [...untracked].sort(),
  };
}

async function getGitBranch(workspaceRoot: string): Promise<string> {
  const result = await runGit(workspaceRoot, ["branch", "--show-current"]);
  return result.stdout.trim();
}

function parseGitStatusBranch(line: string | undefined): string {
  if (!line?.startsWith("## ")) return "";
  // A repository without commits says "No commits yet on main" (older git:
  // "Initial commit on main").
  const branchText = line
    .slice(3)
    .replace(/^(No commits yet|Initial commit) on /, "");
  const upstreamIndex = branchText.indexOf("...");
  if (upstreamIndex !== -1) return branchText.slice(0, upstreamIndex);
  const detachedPrefix = "HEAD (no branch)";
  if (branchText.startsWith(detachedPrefix)) return "HEAD";
  return branchText;
}

function parseGitPorcelainLine(
  line: string,
): { indexStatus: string; worktreeStatus: string; path: string } | null {
  const [indexStatus, worktreeStatus] = line;
  if (line.length < 4 || !indexStatus || !worktreeStatus) return null;
  const rawPath = line.slice(3);
  const renamedPath = rawPath.includes(" -> ")
    ? rawPath.slice(rawPath.lastIndexOf(" -> ") + 4)
    : rawPath;

  return {
    indexStatus,
    worktreeStatus,
    path: stripPorcelainQuotes(renamedPath),
  };
}

function stripPorcelainQuotes(filePath: string): string {
  if (!filePath.startsWith('"') || !filePath.endsWith('"')) return filePath;
  try {
    return JSON.parse(filePath) as string;
  } catch {
    return filePath.slice(1, -1);
  }
}

function sortUnique(values: string[]): string[] {
  return [...new Set(values)].sort();
}

// git_diff -------------------------------------------------------------------

const GIT_DIFF_MAX_BYTES = 64 * 1024;

export async function gitDiff(
  workspaceRoot: string,
  input: GitDiffInput,
  { isKeptBack = secretsOf(workspaceRoot) }: ToolOptions = {},
): Promise<GitDiffOutput> {
  const named = input.path
    ? resolveWithinWorkspace(workspaceRoot, input.path)
    : null;
  const args = [
    // `git diff` has its own switch for not writing the index: see `runGit`.
    "-c",
    "diff.autoRefreshIndex=false",
    "diff",
    "--find-renames",
    // Never a submodule's files, which aren't in the list below.
    "--submodule=short",
    ...(input.staged ? ["--staged"] : []),
  ];
  const scope = named ?? ":/";

  const [{ stdout: top }, { stdout: changed }] = await Promise.all([
    runGit(workspaceRoot, ["rev-parse", "--show-toplevel"]),
    runGit(workspaceRoot, [
      ...args,
      "--name-status",
      "--no-relative",
      "-z",
      "--",
      scope,
    ]),
  ]);
  const root = top.replace(/\n$/, "");
  const isSkipped = (file: string) => {
    const absolute = path.join(root, file);
    // The file that was named has been asked about.
    return absolute !== named && isKeptBack(absolute);
  };
  // A renamed file shows its content under both names.
  const skipped = changedFiles(changed).flatMap((files) =>
    files.some(isSkipped) ? files : [],
  );

  const { stdout } = await runGit(workspaceRoot, [
    ...args,
    "--",
    scope,
    ...skipped.map((file) => `:(top,literal,exclude)${file}`),
  ]);
  return {
    ...capGitDiffBytes(stdout),
    ...skippedOf(
      skipped.map((file) => displayPath(workspaceRoot, path.join(root, file))),
    ),
  };
}

/** From `--name-status -z`: the file, or both names of a renamed one. */
function changedFiles(output: string): string[][] {
  const parts = output.split("\0");
  const files: string[][] = [];
  while (parts.length > 1) {
    const [status = "", first = ""] = parts.splice(0, 2);
    files.push(/^[RC]/.test(status) ? [first, ...parts.splice(0, 1)] : [first]);
  }
  return files;
}

function capGitDiffBytes(diff: string): GitDiffOutput {
  if (Buffer.byteLength(diff, "utf8") <= GIT_DIFF_MAX_BYTES) {
    return { diff, truncated: false };
  }
  const buf = Buffer.from(diff, "utf8").subarray(0, GIT_DIFF_MAX_BYTES);
  return { diff: buf.toString("utf8"), truncated: true };
}

// Spawns that can run git name `process.env`, which is what they would get
// anyway, so that tests can take git's variables out of it: the default is the
// environment this process started with (see `scripts/test-preload.ts`).
//
// Only for commands that read. Git may still write what it learned to the
// index, which would get in the way of a commit at the same moment: not here.
async function runGit(
  workspaceRoot: string,
  args: string[],
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(["git", ...args], {
    cwd: workspaceRoot,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `git exited with code ${exitCode}`);
  }

  return { stdout, stderr, exitCode };
}
