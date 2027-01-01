import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  type Dirent,
  fchmodSync,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { QUIET_GIT } from "../git/read-only-git";
import { outsideProgram } from "../processes/outside-program";
import { isHiddenFile, isTemplate } from "./hidden-files";

/**
 * The sticky bit, which macOS ignores for files. newcode sets it on the
 * secrets in the folders that commands may write to, and the sandbox refuses
 * to read any file with it (ADR-0017). It is part of the file, so it stays
 * when a command moves, swaps or clones the file or a folder it is in.
 */
export const SECRET_MARK = 0o1000;

/** All that a file's mode says about who may do what, without the mark. */
export const PERMISSIONS = 0o7777 & ~SECRET_MARK;

export type SecretMarks = {
  /**
   * Whether every secret has the mark. If not, the sandbox has to go by the
   * names alone.
   */
  isComplete: boolean;
  /** Files with a secret's name that git has too, exactly as they are. */
  open: string[];
  /** Secrets with another name that can't have the mark. */
  closed: string[];
};

/** The most files that `open` or `closed` name: the profile has them all. */
const MAX_NAMED = 300;
/** A look that takes longer than this ends, and isn't complete. */
const MAX_LOOK_MS = 5_000;
/** How many folders are read at the same time. */
const MAX_READS = 32;

const UNSEARCHED = new Set([".git", "node_modules", "site-packages"]);

/**
 * Finds the secrets and marks them, each time it is called: a command can come
 * right after the user made one. In a project that is too big for that, it
 * doesn't try again, so that every command there is treated the same.
 */
export function createSecretMarks({
  workspace,
  writable,
}: {
  /** Null when it can't be searched, as when it is the home folder. */
  workspace: string | null;
  /** All real folders that commands may write to, but newcode's cache. */
  writable: readonly string[];
}): () => Promise<SecretMarks> {
  const roots = [...(workspace === null ? [] : [workspace]), ...writable];
  let tooBig: SecretMarks | null = null;
  return async () => {
    if (tooBig !== null) {
      return tooBig;
    }
    const deadline = performance.now() + MAX_LOOK_MS;
    const marks = await look(roots, workspace, deadline);
    if (performance.now() > deadline) {
      tooBig = { ...marks, isComplete: false };
    }
    return marks;
  };
}

async function look(
  roots: readonly string[],
  workspace: string | null,
  deadline: number,
): Promise<SecretMarks> {
  const found = await findSecrets(roots, deadline);
  const closed = new Set<string>();
  let isComplete = found.isComplete && workspace !== null;

  const committed =
    workspace === null
      ? new Map<string, string>()
      : await committedFiles(workspace, found.files);
  const open: string[] = [];
  for (const file of found.files) {
    const state = settle(file, committed.get(file) ?? null);
    if (state === "open") {
      open.push(file);
    } else if (state === "failed") {
      isComplete = false;
      if (!isHiddenFile(file)) {
        closed.add(file);
      }
    }
  }
  for (const file of found.outside) {
    if (closed.size < MAX_NAMED) {
      // It can't be moved from there, so its path is enough.
      closed.add(file);
    } else if (settle(file, null) === "failed") {
      isComplete = false;
    }
  }
  return { isComplete, open, closed: [...closed].slice(0, MAX_NAMED) };
}

type Found = {
  /** Secrets in the folders that were searched, by their real paths. */
  files: Set<string>;
  /** What links called `.env` or the like lead to elsewhere. */
  outside: Set<string>;
  isComplete: boolean;
};

async function findSecrets(
  roots: readonly string[],
  deadline: number,
): Promise<Found> {
  const found: Found = {
    files: new Set(),
    outside: new Set(),
    isComplete: true,
  };
  const seen = new Set<string>();
  // The nearest first: a project can't hide a link behind many others.
  let level = [...new Set(roots)];
  while (level.length > 0) {
    const next: string[] = [];
    for (let start = 0; start < level.length; start += MAX_READS) {
      if (performance.now() > deadline) {
        found.isComplete = false;
        return found;
      }
      const folders = level
        .slice(start, start + MAX_READS)
        .filter((folder) => !seen.has(folder));
      for (const inside of await Promise.all(
        folders.map((folder) => lookInto(folder, roots, found)),
      )) {
        next.push(...inside);
      }
      for (const folder of folders) {
        seen.add(folder);
      }
    }
    level = next;
  }
  return found;
}

/** Adds the secrets of one folder, and gives the folders in it. */
async function lookInto(
  folder: string,
  roots: readonly string[],
  found: Found,
): Promise<string[]> {
  const entries = await entriesOf(folder);
  if (entries === null) {
    found.isComplete = false;
    return [];
  }
  const folders: string[] = [];
  for (const entry of entries) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (!UNSEARCHED.has(entry.name)) {
        folders.push(file);
      }
    } else if (isHiddenFile(file)) {
      if (entry.isSymbolicLink()) {
        await addTarget(file, roots, found);
      } else if (entry.isFile()) {
        found.files.add(file);
      } else {
        // A pipe, as some password managers make: marks are for files.
        found.isComplete = false;
      }
    }
  }
  return folders;
}

async function addTarget(
  link: string,
  roots: readonly string[],
  found: Found,
): Promise<void> {
  let target: string;
  try {
    target = await realpath(link);
    // Not `/dev/null`, which some link to instead of having a `.env`.
    if (!(await stat(target)).isFile() || isTemplate(target)) {
      return;
    }
  } catch {
    // It leads nowhere, or to where the user can't look either.
    return;
  }
  if (roots.some((root) => target.startsWith(root + path.sep))) {
    found.files.add(target);
  } else if (!isHiddenFile(target)) {
    found.outside.add(target);
  }
}

/** Null when it can't be read, though it is the user's own. */
async function entriesOf(folder: string): Promise<Dirent[] | null> {
  try {
    return await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (isGone(error)) {
      return [];
    }
    try {
      // Closed to commands too, for good: only the owner can open it.
      return (await lstat(folder)).uid === process.getuid?.() ? null : [];
    } catch {
      return [];
    }
  }
}

/**
 * Marks a secret, or takes the mark off a file that git has just like that.
 * Goes through the open file: outside the sandbox, a name could lead to
 * another file by the time it is used again.
 */
function settle(
  file: string,
  committed: string | null,
): "marked" | "open" | "failed" {
  let fd: number;
  try {
    fd = openSync(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    return isGone(error) ? "marked" : "failed";
  }
  try {
    const { mode, size } = fstatSync(fd);
    const isMarked = (mode & SECRET_MARK) !== 0;
    const isOpen =
      committed !== null &&
      size <= MAX_COMPARED &&
      isBlob(readFileSync(fd), committed);
    if (isOpen === isMarked) {
      const rest = mode & PERMISSIONS;
      fchmodSync(fd, isOpen ? rest : rest | SECRET_MARK);
      // Some disks, such as exFAT, and Bun before 1.4.0 drop it without a word.
      if (!isOpen && (fstatSync(fd).mode & SECRET_MARK) === 0) {
        return "failed";
      }
    }
    return isOpen ? "open" : "marked";
  } catch {
    return "failed";
  } finally {
    closeSync(fd);
  }
}

/** Secrets are small. */
const MAX_COMPARED = 1024 * 1024;

/** Whether git would keep exactly this under that name. */
function isBlob(content: Buffer, name: string): boolean {
  return (
    createHash(name.length === 64 ? "sha256" : "sha1")
      .update(`blob ${content.length}\0`)
      .update(content)
      .digest("hex") === name
  );
}

/** What git has for those files, by its own names: hashes of the content. */
async function committedFiles(
  workspace: string,
  files: ReadonlySet<string>,
): Promise<Map<string, string>> {
  const inside = [...files]
    .filter((file) => file.startsWith(workspace + path.sep))
    .slice(0, MAX_NAMED)
    .map((file) => path.relative(workspace, file));
  if (inside.length === 0) {
    return new Map();
  }
  try {
    const { argv, env } = outsideProgram(
      [
        "git",
        ...QUIET_GIT.args,
        "--literal-pathspecs",
        "ls-files",
        "--stage",
        "-z",
        "--",
        ...inside,
      ],
      { ...process.env, ...QUIET_GIT.env },
    );
    const proc = Bun.spawn(argv, {
      cwd: workspace,
      env,
      stdout: "pipe",
      stderr: "ignore",
    });
    const listed = await new Response(proc.stdout).text();
    return (await proc.exited) === 0
      ? new Map(entriesOfIndex(listed, workspace))
      : new Map();
  } catch {
    // No git here: then nothing is committed.
    return new Map();
  }
}

/** `mode hash stage<tab>file`, but no links and no conflicts. */
function entriesOfIndex(listed: string, workspace: string): [string, string][] {
  return listed.split("\0").flatMap((line) => {
    const [, name, file] = /^100\d{3} ([0-9a-f]+) 0\t(.+)$/s.exec(line) ?? [];
    return name === undefined || file === undefined
      ? []
      : [[path.join(workspace, file), name] satisfies [string, string]];
  });
}

function isGone(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" ||
      error.code === "ENOTDIR" ||
      // It became a link.
      error.code === "ELOOP")
  );
}
