import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

/**
 * Ignored files that are hard to get back, by name: local settings, keys and
 * credentials. Unlike build output, nothing can make them again, so undo
 * covers them whichever tool changed them.
 */
const PRECIOUS_NAMES = [
  ".env*",
  ".dev.vars*",
  "*.local",
  "*.local.*",
  "local.settings.json",
  "local.properties",
  ".npmrc",
  ".netrc",
  "*.pem",
  "*.key",
  "*.tfvars",
  "credentials*",
  "secrets.*",
].map((pattern) => new Bun.Glob(pattern));

export const MAX_PRECIOUS_BYTES = 1024 * 1024;

/** Folders that are rebuilt or downloaded, and can be huge. */
export const REBUILT_FOLDERS = ["node_modules", ".venv", "venv", "__pycache__"];
const SKIPPED_FOLDERS = new Set([
  ...REBUILT_FOLDERS,
  ".cache",
  ".git",
  ".gradle",
  ".next",
  ".turbo",
  "build",
  "dist",
  "out",
  "target",
  "vendor",
]);

/** Keeps the search through ignored folders short. */
const MAX_SEARCH_DEPTH = 3;
const MAX_SEARCHED_ENTRIES = 5_000;

/**
 * The precious files among what git ignores. `ignored` is as `git ls-files
 * --directory` prints it: paths from `root`, where a trailing slash means a
 * whole folder.
 */
export async function findPreciousFiles(
  root: string,
  ignored: readonly string[],
): Promise<string[]> {
  const found: string[] = [];
  let searched = 0;

  async function search(folder: string, depth: number): Promise<void> {
    if (SKIPPED_FOLDERS.has(path.basename(folder))) {
      return;
    }
    const entries = await readdir(path.join(root, folder), {
      withFileTypes: true,
    }).catch(() => []);
    // A repository of its own, which is recorded separately.
    if (entries.some(({ name }) => name === ".git")) {
      return;
    }
    for (const entry of entries) {
      searched += 1;
      if (searched > MAX_SEARCHED_ENTRIES) {
        return;
      }
      const entryPath = `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (depth < MAX_SEARCH_DEPTH) {
          await search(entryPath, depth + 1);
        }
      } else if (entry.isFile() && isPreciousName(entry.name)) {
        found.push(entryPath);
      }
    }
  }

  for (const entry of ignored) {
    if (entry.endsWith("/")) {
      await search(entry.slice(0, -1), 1);
    } else if (isPreciousName(path.posix.basename(entry))) {
      found.push(entry);
    }
  }

  const sized = await Promise.all(
    found.map(async (file) => {
      const stats = await lstat(path.join(root, file)).catch(() => null);
      return stats?.isFile() === true && stats.size <= MAX_PRECIOUS_BYTES
        ? [file]
        : [];
    }),
  );
  return sized.flat();
}

function isPreciousName(name: string): boolean {
  return PRECIOUS_NAMES.some((pattern) => pattern.match(name));
}
