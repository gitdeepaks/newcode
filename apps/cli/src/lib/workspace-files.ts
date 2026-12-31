import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { useSyncExternalStore } from "react";
import { workspaceRoot } from "./workspace-root";

export type WorkspaceFile = {
  /** From the project's root. A folder ends in `/`. */
  path: string;
  type: "file" | "directory";
};

const IGNORED_FOLDERS = new Set([".git", ".turbo", "dist", "node_modules"]);

/** Far more than anyone picks from. The nearest to the root are kept. */
const MAX_FILES = 100_000;

/** How many folders are read at once. */
const AT_ONCE = 64;

/**
 * The files and folders of a project, folders first. One that can't be read
 * is left out: it must not cost the user the others.
 */
export async function listFiles(
  root: string,
  maxFiles = MAX_FILES,
): Promise<WorkspaceFile[]> {
  const files: WorkspaceFile[] = [];
  let folders = [""];
  // Level by level, so that a huge folder deep down doesn't hide the rest.
  while (folders.length > 0 && files.length < maxFiles) {
    const deeper: string[] = [];
    for (let at = 0; at < folders.length; at += AT_ONCE) {
      const read = await Promise.all(
        folders.slice(at, at + AT_ONCE).map(async (folder) => ({
          folder,
          entries: await entriesOf(root, folder),
        })),
      );
      for (const { folder, entries } of read) {
        for (const entry of entries) {
          const path = `${folder}${entry.name}`;
          if (entry.isFile()) {
            files.push({ path, type: "file" });
          } else if (entry.isDirectory() && !IGNORED_FOLDERS.has(entry.name)) {
            files.push({ path: `${path}/`, type: "directory" });
            deeper.push(`${path}/`);
          }
        }
      }
    }
    folders = deeper;
  }
  const { compare } = new Intl.Collator();
  return files
    .slice(0, maxFiles)
    .sort((first, second) =>
      first.type === second.type
        ? compare(first.path, second.path)
        : first.type === "directory"
          ? -1
          : 1,
    );
}

async function entriesOf(root: string, folder: string) {
  try {
    return await readdir(join(root, folder), { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * Those that match, best first: the name begins with it, has it in it, or
 * only the way there has.
 */
export function findFiles(
  files: readonly WorkspaceFile[],
  query: string,
  limit: number,
): WorkspaceFile[] {
  if (query === "") {
    return files.slice(0, limit);
  }
  const wanted = query.toLowerCase();
  const ranks: WorkspaceFile[][] = [[], [], []];
  for (const file of files) {
    const path = file.path.toLowerCase();
    if (path.includes(wanted)) {
      const name = path.slice(path.lastIndexOf("/", path.length - 2) + 1);
      const rank = name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : 2;
      ranks[rank]?.push(file);
    }
  }
  return ranks.flat().slice(0, limit);
}

let known: readonly WorkspaceFile[] = [];
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();

async function readAgain() {
  known = await listFiles(workspaceRoot);
  reading = null;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The project's files, as they were when they were last read. */
export const workspaceFiles = {
  use: () => useSyncExternalStore(subscribe, () => known),
  /** Reads them in the background, unless that is under way. */
  refresh() {
    reading ??= readAgain();
  },
};
