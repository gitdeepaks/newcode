import { lstat, mkdir, readdir, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import { describeChange } from "../edits/file-diff";
import { readOnlyGit } from "../git/read-only-git";
import { createSecretCheck, isMarked } from "../sandbox/secret-files";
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
import { readText, readTextToChangeOrNull } from "./text-files";

// read_file ------------------------------------------------------------------

export async function readFile(
  workspaceRoot: string,
  input: ReadFileInput,
  { reads, mayShow }: ToolOptions = {},
): Promise<ReadFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  const { text, encoding } = await readText(abs, input.path, mayShow);
  // Part of a file counts: the edit itself has to match what is there. So
  // does one that can't be shown, which a patch may delete.
  reads?.saw(realPathOf(abs), text);
  switch (encoding) {
    case "utf-8":
      return readPage(text, input);
    case "unknown":
      return { ...readPage(text, input), notUtf8: true };
    case "utf-16":
      throw new Error(
        `${input.path} is UTF-16, which read_file can't show. Read it with bash: iconv -f UTF-16 -t UTF-8.`,
      );
    case "binary":
      throw new Error(`${input.path} is a binary file, not text.`);
  }
}

// write_file -----------------------------------------------------------------

export async function writeFile(
  workspaceRoot: string,
  input: WriteFileInput,
  { reads, mayShow }: ToolOptions = {},
): Promise<WriteFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  await mkdir(path.dirname(abs), { recursive: true });
  const before = await changeFile(abs, async (realPath) => {
    const existing = await readTextToChangeOrNull(
      realPath,
      input.path,
      mayShow,
    );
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
  const unreadable: string[] = [];
  let truncated = false;

  if (input.recursive) {
    const queue: string[] = [root];
    while (queue.length > 0 && entries.length < LIST_MAX_ENTRIES) {
      const dir = queue.shift();
      if (dir === undefined) {
        break;
      }
      const dirents = await readFolder(dir, dir === root ? null : unreadable);
      for (const dirent of dirents) {
        if (entries.length >= LIST_MAX_ENTRIES) {
          truncated = true;
          break;
        }
        const full = path.join(dir, dirent.name);
        const entry = await toListEntry(full, dirent.name, root);
        // A link to a folder is only named: some lead back up, and then the
        // same files would come again and again.
        const isLinkedFolder =
          entry.type === "directory" && dirent.isSymbolicLink();
        entries.push(isLinkedFolder ? { ...entry, type: "symlink" } : entry);
        if (entry.type === "directory" && !isLinkedFolder) {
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

  return {
    entries,
    truncated,
    ...unreadableOf(unreadable.map((dir) => path.relative(root, dir))),
  };
}

/** One that the system refuses to show is empty, and noted in `unreadable`. */
async function readFolder(dir: string, unreadable: string[] | null) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (unreadable === null) {
      throw error;
    }
    unreadable.push(dir);
    return [];
  }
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
  const args = ["--files", "--null", "--glob", pattern, "--", target];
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

  const unreadable = unreadableIn(stderr, exitCode, target);

  const paths: string[] = [];
  let truncated = false;
  for (const raw of stdout.split("\0")) {
    if (!raw) continue;
    if (paths.length >= GLOB_MAX_PATHS) {
      truncated = true;
      break;
    }

    const resolved = resolveWithinWorkspace(workspaceRoot, raw);
    paths.push(toWorkspaceRelativePath(workspaceRoot, resolved));
  }

  return {
    paths: paths.sort(),
    truncated,
    ...unreadableOf(unreadable.map((file) => displayPath(workspaceRoot, file))),
  };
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
    return isKeptBack(file) || (real !== file && isKeptBack(real));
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

  // Again, now that they were read: a command can move a secret meanwhile.
  const moved = new Set(
    [...perFile.keys()].filter((file) =>
      isSkipped(path.resolve(workspaceRoot, file)),
    ),
  );
  if (moved.size > 0) {
    throw new Error(
      `${[...moved].join(", ")} changed during the search. Search again.`,
    );
  }

  const unreadable = unreadableIn(stderr, exitCode, target).filter(
    (file) => !isSkipped(file),
  );
  const notSearched = {
    ...skippedOf(skipped),
    ...unreadableOf(unreadable.map((file) => displayPath(workspaceRoot, file))),
  };
  if (leftOut.size === 0) {
    return { matches, truncated: false, ...notSearched };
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
    ...notSearched,
  };
}

const SKIPPED_NAMED_FILES = 10;

function skippedOf(files: readonly string[]): { skipped?: SkippedFiles } {
  return files.length === 0 ? {} : { skipped: firstOf(files) };
}

function unreadableOf(files: readonly string[]): {
  unreadable?: SkippedFiles;
} {
  return files.length === 0 ? {} : { unreadable: firstOf(files) };
}

function firstOf(files: readonly string[]): SkippedFiles {
  return {
    files: [...files].sort().slice(0, SKIPPED_NAMED_FILES),
    fileCount: files.length,
  };
}

/**
 * What ripgrep couldn't open on its way: its exit code is the same as for a
 * bad pattern, which throws here, as does a target that can't be opened.
 */
function unreadableIn(
  stderr: string,
  exitCode: number,
  target: string,
): string[] {
  // It exits with 1 when there are no matches, which is no error.
  if (exitCode === 0 || exitCode === 1) {
    return [];
  }
  const files = stderr
    .trim()
    .split(/\n(?=rg: )/)
    .map((line) => {
      // Of a target it says "rg: x: IO error for operation on x: …".
      const [, file, twice] =
        /^rg: (.+?)(: IO error for operation on \1)?: [^:]+ \(os error \d+\)$/s.exec(
          line,
        ) ?? [];
      return twice === undefined ? file : target;
    });
  const named = files.filter((file) => file !== undefined);
  if (named.length < files.length || named.includes(target)) {
    throw new Error(stderr.trim() || `ripgrep exited with code ${exitCode}`);
  }
  return [...new Set(named)];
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
    // Names as they are. Without it, git writes "\\340\\244" for a letter.
    "-z",
  ]);
  const lines = status.stdout.split("\0").filter(Boolean);
  const branch =
    parseGitStatusBranch(lines[0]) || (await getGitBranch(workspaceRoot));
  const staged = new Set<string>();
  const unstaged = new Set<string>();
  const untracked = new Set<string>();

  const entries = lines.slice(1).values();
  for (const line of entries) {
    const parsed = parseGitPorcelainLine(line);
    if (!parsed) continue;
    if (/[RC]/.test(parsed.indexStatus + parsed.worktreeStatus)) {
      // The old name comes after the new one.
      entries.next();
    }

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

  return { indexStatus, worktreeStatus, path: line.slice(3) };
}

function sortUnique(values: string[]): string[] {
  return [...new Set(values)].sort();
}

// git_diff -------------------------------------------------------------------

const GIT_DIFF_MAX_BYTES = 64 * 1024;

export async function gitDiff(
  workspaceRoot: string,
  input: GitDiffInput,
  { isKeptBack = secretsOf(workspaceRoot), mayShow = [] }: ToolOptions = {},
): Promise<GitDiffOutput> {
  const named = input.path
    ? resolveWithinWorkspace(workspaceRoot, input.path)
    : null;
  const args = [
    "--find-renames",
    // Never a submodule's files, which aren't in the list below.
    "--submodule=short",
    ...(input.staged ? ["--staged"] : []),
  ];
  const scope = named ?? ":/";

  const [{ stdout: top }, { stdout: changed }] = await Promise.all([
    runGit(workspaceRoot, ["rev-parse", "--show-toplevel"]),
    runGit(workspaceRoot, [
      "diff",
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
    // The file that was named has been asked about, as what it was then.
    return absolute === named
      ? isMarked(absolute) && !mayShow.includes(absolute)
      : isKeptBack(absolute);
  };
  // A renamed file shows its content under both names.
  const findSkipped = () =>
    changedFiles(changed).flatMap((files) =>
      files.some(isSkipped) ? files : [],
    );
  const skipped = findSkipped();

  const { stdout } = await runGit(workspaceRoot, [
    "diff",
    ...args,
    "--",
    scope,
    ...skipped.map((file) => `:(top,literal,exclude)${file}`),
  ]);
  // A command can have put a secret in a file's place meanwhile.
  if (findSkipped().length > skipped.length) {
    throw new Error("Files changed while git compared them. Try again.");
  }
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
async function runGit(
  workspaceRoot: string,
  args: Parameters<typeof readOnlyGit>[1],
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const { argv, env } = await readOnlyGit(workspaceRoot, args);
  const proc = Bun.spawn(argv, {
    cwd: workspaceRoot,
    env,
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
