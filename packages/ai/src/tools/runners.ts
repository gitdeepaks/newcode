import {
  readFile as fsReadFile,
  lstat,
  mkdir,
  readdir,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { missingEnv, missingEnvNote, shellEnv } from "../permissions/shell-env";
import { sandboxNote } from "../sandbox/sandbox";
import { resolveWithinWorkspace } from "../workspace";
import type { ToolOptions } from "./definition";
import { changeFile, replaceFile } from "./file-writes";
import { gitToolNote } from "./git-tools";
import { ripgrepPath } from "./ripgrep";
import type {
  BashInput,
  BashOutput,
  DeleteFileInput,
  DeleteFileOutput,
  EditFileInput,
  EditFileOutput,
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
  WriteFileInput,
  WriteFileOutput,
} from "./specs";

// read_file ------------------------------------------------------------------

// Tight defaults to keep multi-step loops inside the 30k ITPM budget. Model
// can request more via offset/limit when it actually needs the rest.
const READ_DEFAULT_LIMIT = 120;
const READ_MAX_BYTES = 6 * 1024;

export async function readFile(
  workspaceRoot: string,
  input: ReadFileInput,
): Promise<ReadFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  const raw = await fsReadFile(abs, "utf8");

  const lines = raw.split("\n");
  const totalLines = lines.length;
  const offset = input.offset ?? 0;
  const limit = input.limit ?? READ_DEFAULT_LIMIT;

  const slice = lines.slice(offset, offset + limit);
  let truncated = offset + limit < totalLines || offset > 0;
  let content = slice.join("\n");

  if (content.length > READ_MAX_BYTES) {
    content = content.slice(0, READ_MAX_BYTES);
    truncated = true;
  }

  return { content, totalLines, truncated };
}

// write_file -----------------------------------------------------------------

export async function writeFile(
  workspaceRoot: string,
  input: WriteFileInput,
): Promise<WriteFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  await mkdir(path.dirname(abs), { recursive: true });
  await changeFile(abs, (realPath) => replaceFile(realPath, input.content));
  return { bytesWritten: Buffer.byteLength(input.content, "utf8") };
}

// delete_file ----------------------------------------------------------------

export async function deleteFile(
  workspaceRoot: string,
  input: DeleteFileInput,
): Promise<DeleteFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  return changeFile(abs, async () => {
    const target = await lstat(abs);

    if (target.isDirectory()) {
      throw new Error(
        `delete_file only removes files; ${input.path} is a directory`,
      );
    }

    // `abs`, not the real path: deleting a link leaves the file it names.
    await unlink(abs);
    return { deleted: true };
  });
}

// edit_file ------------------------------------------------------------------

export async function editFile(
  workspaceRoot: string,
  input: EditFileInput,
): Promise<EditFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, input.path);
  return changeFile(abs, async (realPath) => {
    const original = await fsReadFile(realPath, "utf8");

    const occurrences = countOccurrences(original, input.oldString);
    if (occurrences === 0) {
      throw new Error(`oldString not found in ${input.path}`);
    }
    if (occurrences > 1 && !input.replaceAll) {
      throw new Error(
        `oldString matches ${occurrences} locations in ${input.path}; pass replaceAll: true or supply a unique oldString`,
      );
    }

    const updated = input.replaceAll
      ? original.split(input.oldString).join(input.newString)
      : // A function, since `replace` gives `$&` and `$$` in a string meaning.
        original.replace(input.oldString, () => input.newString);

    await replaceFile(realPath, updated);
    return { replacements: input.replaceAll ? occurrences : 1 };
  });
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let from = 0;
  while (true) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) return count;
    count++;
    from = idx + needle.length;
  }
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

const GREP_MAX_MATCHES = 500;

export async function grep(
  workspaceRoot: string,
  input: GrepInput,
): Promise<GrepOutput> {
  const target = input.path
    ? resolveWithinWorkspace(workspaceRoot, input.path)
    : workspaceRoot;

  const args = [
    "--line-number",
    "--no-heading",
    // Left out by default when the target is a single file.
    "--with-filename",
    "--color=never",
    "--max-count=50",
  ];
  if (input.caseInsensitive) args.push("--ignore-case");
  if (input.glob) args.push("--glob", input.glob);
  args.push("--", input.pattern, target);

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

  // ripgrep exits 1 when there are no matches — that's not an error.
  if (exitCode !== 0 && exitCode !== 1) {
    throw new Error(stderr.trim() || `ripgrep exited with code ${exitCode}`);
  }

  const matches: GrepOutput["matches"] = [];
  let truncated = false;
  for (const raw of stdout.split("\n")) {
    if (!raw) continue;
    if (matches.length >= GREP_MAX_MATCHES) {
      truncated = true;
      break;
    }
    const parsed = parseRgLine(raw);
    if (parsed) matches.push(parsed);
  }

  return { matches, truncated };
}

function parseRgLine(line: string): GrepOutput["matches"][number] | null {
  // Format: "path:line:text"
  const firstColon = line.indexOf(":");
  if (firstColon === -1) return null;
  const secondColon = line.indexOf(":", firstColon + 1);
  if (secondColon === -1) return null;
  const path = line.slice(0, firstColon);
  const lineNumber = Number(line.slice(firstColon + 1, secondColon));
  if (!Number.isInteger(lineNumber) || lineNumber < 1) return null;
  const text = line.slice(secondColon + 1);
  return { path, line: lineNumber, text };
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
): Promise<GitDiffOutput> {
  const args = ["diff"];
  if (input.staged) args.push("--staged");
  if (input.path) {
    args.push("--", resolveWithinWorkspace(workspaceRoot, input.path));
  }

  const result = await runGit(workspaceRoot, args);
  return capGitDiffBytes(result.stdout);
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
  args: string[],
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn(["git", ...args], {
    cwd: workspaceRoot,
    env: process.env,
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

// bash -----------------------------------------------------------------------

const BASH_DEFAULT_TIMEOUT_MS = 60_000;
const BASH_MAX_BYTES = 64 * 1024;

export async function bash(
  workspaceRoot: string,
  input: BashInput,
  { passEnv = [], sandbox }: ToolOptions = {},
): Promise<BashOutput> {
  const timeoutMs = input.timeoutMs ?? BASH_DEFAULT_TIMEOUT_MS;
  const command = ["bash", "-c", input.command];
  const env = shellEnv(passEnv);
  const run = sandbox?.isOn
    ? sandbox.wrap(command, env)
    : { argv: command, env };

  const proc = Bun.spawn(run.argv, {
    cwd: workspaceRoot,
    env: run.env,
    stdout: "pipe",
    stderr: "pipe",
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill("SIGKILL");
  }, timeoutMs);

  try {
    const [stdoutRaw, stderrRaw, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    const stdout = capBashBytes(stdoutRaw);
    const stderr = capBashBytes(stderrRaw);
    const missing = missingEnv(
      {
        command: input.command,
        output: `${stdout.text}\n${stderr.text}`,
        exitCode,
      },
      passEnv,
    );
    const truncated = stdout.truncated || stderr.truncated;
    const stopped =
      sandbox?.isOn && exitCode !== 0
        ? (gitToolNote(input.command) ??
          sandboxNote(`${stdout.text}\n${stderr.text}`))
        : null;
    const notes = [
      missing === null ? null : missingEnvNote(missing),
      stopped,
    ].filter((note) => note !== null);

    return {
      stdout: stdout.text,
      stderr: [stderr.text, ...notes].join("\n"),
      exitCode,
      truncated,
      timedOut,
      ...(missing === null ? {} : { missingEnv: missing }),
    };
  } finally {
    clearTimeout(timer);
  }
}

function capBashBytes(text: string): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text, "utf8") <= BASH_MAX_BYTES) {
    return { text, truncated: false };
  }
  const buf = Buffer.from(text, "utf8").subarray(0, BASH_MAX_BYTES);
  return { text: buf.toString("utf8"), truncated: true };
}
