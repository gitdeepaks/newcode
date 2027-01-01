import { existsSync } from "node:fs";
import { readdir, realpath } from "node:fs/promises";
import { homedir, platform, release } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import { definitionPlaces, isInPlace } from "../definitions/definition-places";
import { readOnlyGit } from "../git/read-only-git";
import { isHiddenFile } from "../sandbox/hidden-files";
import { isMarked } from "../sandbox/secret-files";
import { gitStatus } from "../tools/runners";
import { readText } from "../tools/text-files";
import {
  ENVIRONMENT_TREE_MAX_CHARS,
  INSTRUCTION_FILE_MAX_CHARS,
  PROJECT_INSTRUCTIONS_MAX_CHARS,
  type ProjectContext,
  type ProjectEnvironment,
  type ProjectInstruction,
} from "./schema";

/** Instruction files per directory: the first that exists wins. */
const PROJECT_FILE_CANDIDATES = ["AGENTS.md", "CLAUDE.md"];
/** Read from every directory as well as the AGENTS.md/CLAUDE.md pick. */
const NEWCODE_INSTRUCTIONS = join(".newcode", "instructions.md");
/** The user's own file for newcode, relative to the home directory. */
const USER_FILE = join(".config", "newcode", "AGENTS.md");
/** Written for another program, so it is read only if the user says so. */
const CLAUDE_USER_FILE = join(".claude", "CLAUDE.md");
/** Children listed per directory in the tree before "… N more". */
const TREE_CHILDREN_PER_DIRECTORY = 12;
/** Skipped when listing a directory that isn't a git repository. */
const UNTRACKED_TREE_SKIP = new Set(["node_modules", "dist", "build"]);

export type DiscoverProjectContextOptions = {
  workspaceRoot: string;
  /** Where user files live; null skips them (the eval runner does). */
  homeDir?: string | null;
  /** Whether the user lets newcode read and send `~/.claude/CLAUDE.md`. */
  readClaudeMd?: boolean;
  now?: Date;
};

/**
 * Collects the instruction files that apply to `workspaceRoot` and a short
 * environment block. Instruction files are `AGENTS.md` (or `CLAUDE.md` in
 * the same directory) and `.newcode/instructions.md` in each directory from
 * the git root down to the workspace, plus the user's
 * `~/.config/newcode/AGENTS.md` (or, with `readClaudeMd`,
 * `~/.claude/CLAUDE.md`). A link is followed only within the repository, or
 * within the folder of the user's file. Never throws: a file or command that
 * fails is left out.
 */
export async function discoverProjectContext({
  workspaceRoot,
  homeDir = homedir(),
  readClaudeMd = false,
  now = new Date(),
}: DiscoverProjectContextOptions): Promise<ProjectContext> {
  const gitRoot = findGitRoot(workspaceRoot);
  const [instructions, environment] = await Promise.all([
    discoverInstructions(workspaceRoot, gitRoot, homeDir, readClaudeMd),
    describeEnvironment(workspaceRoot, gitRoot, homeDir, now),
  ]);
  return { instructions, environment };
}

async function discoverInstructions(
  workspaceRoot: string,
  gitRoot: string | null,
  homeDir: string | null,
  readClaudeMd: boolean,
): Promise<ProjectInstruction[]> {
  const found: Array<{
    path: string;
    scope: "user" | "project";
    content: string;
  }> = [];

  if (homeDir !== null) {
    const userFile = await readFirst(
      homeDir,
      readClaudeMd ? [USER_FILE, CLAUDE_USER_FILE] : [USER_FILE],
    );
    if (userFile !== null) {
      found.push({
        path: join("~", userFile.name),
        scope: "user",
        content: userFile.content,
      });
    }
  }

  const projectRoot = gitRoot ?? workspaceRoot;
  for (const directory of directoriesDownTo(projectRoot, workspaceRoot)) {
    const picked = await readFirst(
      directory,
      PROJECT_FILE_CANDIDATES,
      projectRoot,
    );
    const extra = await readFirst(
      directory,
      [NEWCODE_INSTRUCTIONS],
      projectRoot,
    );
    for (const file of [picked, extra]) {
      if (file !== null) {
        found.push({
          path: relative(projectRoot, join(directory, file.name)),
          scope: "project",
          content: file.content,
        });
      }
    }
  }

  return withinBudget(found);
}

/**
 * Caps each file, then the total. The total is spent nearest file first,
 * so when it runs out the user file and the outermost files are cut.
 */
function withinBudget(files: ProjectInstruction[]): ProjectInstruction[] {
  let remaining = PROJECT_INSTRUCTIONS_MAX_CHARS;
  const capped = [...files].reverse().map((file) => {
    const limit = Math.min(INSTRUCTION_FILE_MAX_CHARS, remaining);
    remaining -= Math.min(limit, file.content.length);
    return { ...file, content: truncate(file.content, limit, file.path) };
  });
  return capped.reverse();
}

function truncate(content: string, limit: number, path: string): string {
  if (content.length <= limit) {
    return content;
  }
  return `${content.slice(0, limit)}\n\n[truncated: ${path} has ${content.length} characters; only the first ${limit} are included]`;
}

/**
 * The first candidate that is really in `root`, by default the folder it is
 * named in. One that leads elsewhere is passed over.
 */
async function readFirst(
  directory: string,
  candidates: readonly string[],
  root?: string,
): Promise<{ name: string; content: string } | null> {
  for (const name of candidates) {
    const path = join(directory, name);
    if (!existsSync(path)) {
      continue;
    }
    try {
      const realFile = await realpath(path);
      const realRoot = await realpath(root ?? dirname(path));
      if (
        !mayHoldInstructions(relative(realRoot, realFile)) ||
        isMarked(realFile)
      ) {
        continue;
      }
      const { text, encoding } = await readText(realFile, name);
      const content = text.trim();
      return content === "" || encoding === "binary" || encoding === "utf-16"
        ? null
        : { name, content };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Whether a file, named from the root, is inside it, and isn't one that
 * commands may not read either, or git's own.
 */
function mayHoldInstructions(file: string): boolean {
  const parts = file.split(sep);
  return (
    !isAbsolute(file) &&
    parts[0] !== ".." &&
    !parts.includes(".git") &&
    !isHiddenFile(file)
  );
}

/** The nearest ancestor of `start` (itself included) holding `.git`. */
function findGitRoot(start: string): string | null {
  let current = start;
  for (;;) {
    if (existsSync(join(current, ".git"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

/** `top`, then each directory below it on the way to `bottom`. */
function directoriesDownTo(top: string, bottom: string): string[] {
  const steps = relative(top, bottom);
  if (steps === "" || steps.startsWith("..")) {
    return [bottom];
  }
  const directories = [top];
  for (const part of steps.split(sep)) {
    directories.push(join(directories[directories.length - 1] ?? top, part));
  }
  return directories;
}

async function describeEnvironment(
  workspaceRoot: string,
  gitRoot: string | null,
  homeDir: string | null,
  now: Date,
): Promise<ProjectEnvironment> {
  const [git, entries] = await Promise.all([
    gitRoot === null ? null : describeGit(workspaceRoot),
    gitRoot === null
      ? listUntracked(workspaceRoot)
      : listTracked(workspaceRoot),
  ]);
  const shell = process.env.SHELL;
  return {
    workingDirectory: displayPath(workspaceRoot, homeDir),
    os: `${platform()} ${release()}`,
    shell: shell ? basename(shell) : null,
    date: localDate(now),
    git,
    tree: formatTree(withoutDefinitionFiles(workspaceRoot, entries ?? [])),
  };
}

/**
 * Nothing of a project's Command File or Agent File is sent before the user said yes to
 * it, its name included (ADR-0020). A link can put one where the tree shows it.
 */
function withoutDefinitionFiles(
  workspaceRoot: string,
  entries: readonly string[],
): string[] {
  const places = definitionPlaces({ root: workspaceRoot, userDir: null });
  return entries.filter(
    (entry) =>
      // Deeper ones only show as their folder.
      entry.split("/").length > 2 ||
      !isInPlace(places, realPathOf(join(workspaceRoot, entry))),
  );
}

async function describeGit(
  workspaceRoot: string,
): Promise<ProjectEnvironment["git"]> {
  try {
    const status = await gitStatus(workspaceRoot, {});
    return {
      branch: status.branch === "" ? null : status.branch,
      changedPaths: status.changed.length,
    };
  } catch {
    return null;
  }
}

/** Paths git tracks or would track (ignored files left out). */
async function listTracked(workspaceRoot: string): Promise<string[] | null> {
  try {
    const { argv, env } = await readOnlyGit(workspaceRoot, [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
    ]);
    const proc = Bun.spawn(argv, {
      cwd: workspaceRoot,
      env,
      stdout: "pipe",
      stderr: "ignore",
    });
    const [stdout, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    return exitCode === 0 ? stdout.split("\n").filter(Boolean) : null;
  } catch {
    return null;
  }
}

/** Paths to depth 2 outside git, skipping dot entries and build output. */
async function listUntracked(workspaceRoot: string): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await readdirSafe(workspaceRoot)) {
    if (entry.name.startsWith(".") || UNTRACKED_TREE_SKIP.has(entry.name)) {
      continue;
    }
    if (!entry.isDirectory()) {
      paths.push(entry.name);
      continue;
    }
    const children = await readdirSafe(join(workspaceRoot, entry.name));
    if (children.length === 0) {
      paths.push(`${entry.name}/`);
    }
    for (const child of children) {
      paths.push(
        `${entry.name}/${child.name}${child.isDirectory() ? "/" : ""}`,
      );
    }
  }
  return paths;
}

async function readdirSafe(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * Renders paths as a tree to depth 2: top-level entries, and up to
 * {@link TREE_CHILDREN_PER_DIRECTORY} children under each directory.
 */
export function formatTree(paths: readonly string[]): string {
  const top = new Map<string, Set<string>>();
  for (const path of paths) {
    const [first, second, ...rest] = path.split("/");
    if (first === undefined || first === "") {
      continue;
    }
    if (second === undefined) {
      if (!top.has(first)) {
        top.set(first, new Set());
      }
      continue;
    }
    const directory = `${first}/`;
    const children = top.get(directory) ?? new Set<string>();
    if (second !== "") {
      children.add(rest.length > 0 ? `${second}/` : second);
    }
    top.set(directory, children);
  }

  const lines: string[] = [];
  for (const name of [...top.keys()].sort(compareEntries)) {
    lines.push(name);
    const children = [...(top.get(name) ?? [])].sort(compareEntries);
    for (const child of children.slice(0, TREE_CHILDREN_PER_DIRECTORY)) {
      lines.push(`  ${child}`);
    }
    if (children.length > TREE_CHILDREN_PER_DIRECTORY) {
      lines.push(`  … ${children.length - TREE_CHILDREN_PER_DIRECTORY} more`);
    }
  }
  return capLines(lines, ENVIRONMENT_TREE_MAX_CHARS);
}

/** Directories first, then files, each alphabetical. */
function compareEntries(a: string, b: string): number {
  const aIsDirectory = a.endsWith("/");
  if (aIsDirectory !== b.endsWith("/")) {
    return aIsDirectory ? -1 : 1;
  }
  return a.localeCompare(b);
}

function capLines(lines: readonly string[], maxChars: number): string {
  const kept: string[] = [];
  let used = 0;
  for (const [index, line] of lines.entries()) {
    const note = `… ${lines.length - index} more lines`;
    const isLast = index === lines.length - 1;
    if (used + line.length + (isLast ? 0 : 1 + note.length) > maxChars) {
      kept.push(note);
      break;
    }
    kept.push(line);
    used += line.length + 1;
  }
  return kept.join("\n");
}

function displayPath(path: string, homeDir: string | null): string {
  if (
    homeDir !== null &&
    (path === homeDir || path.startsWith(homeDir + sep))
  ) {
    return join("~", relative(homeDir, path));
  }
  return path;
}

function localDate(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
