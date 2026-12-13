import { lstat, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import {
  deleteJournal,
  fileNameFor,
  isEmptyJournal,
  type Journal,
  listJournals,
  readJournal,
  reposDir,
  saveJournal,
  treesOf,
} from "./journal";
import { listIndexes, pruneShadowRepo } from "./shadow-repo";

export type CleanUpLimits = {
  /** How long a Turn can be undone. */
  maxAgeMs: number;
  /** For all the snapshots on this machine. */
  maxTotalBytes: number;
  /** Younger contents stay: another CLI may be about to use them. */
  graceMs: number;
};

/**
 * Deletes snapshots that are too old, then, while they take too much room,
 * the Sessions used longest ago and at last the oldest Turns of `ownJournal`.
 * The latest Turn of that one always stays.
 */
export async function cleanUpCheckpoints({
  dir,
  ownJournal,
  limits,
  now,
}: {
  dir: string;
  ownJournal: string;
  limits: CleanUpLimits;
  now: number;
}): Promise<void> {
  const sizes = new Map<string, number>();
  for (const workspaceDir of await listFolders(dir)) {
    await dropOldTurns(workspaceDir, now - limits.maxAgeMs);
    sizes.set(workspaceDir, await prune(workspaceDir, limits));
  }
  while (total(sizes) > limits.maxTotalBytes) {
    const changed = await dropOldestUsed([...sizes.keys()], ownJournal);
    if (changed === null) {
      return;
    }
    sizes.set(changed, await prune(changed, limits));
  }
}

async function dropOldTurns(
  workspaceDir: string,
  oldest: number,
): Promise<void> {
  for (const { file, usedAt } of await listJournals(workspaceDir)) {
    const journal = readJournal(file);
    const turns = journal.turns.filter(({ startedAt }) => startedAt >= oldest);
    if (turns.length < journal.turns.length || usedAt < oldest) {
      await keepOnly(file, { ...journal, turns });
    }
  }
}

/** Returns the Workspace it deleted from, or null when nothing can go. */
async function dropOldestUsed(
  workspaceDirs: readonly string[],
  ownJournal: string,
): Promise<string | null> {
  const journals = await Promise.all(
    workspaceDirs.map(async (workspaceDir) =>
      (await listJournals(workspaceDir)).map((journal) => ({
        ...journal,
        workspaceDir,
      })),
    ),
  );
  const [oldest] = journals
    .flat()
    .filter(({ file }) => file !== ownJournal)
    .sort((a, b) => a.usedAt - b.usedAt);
  if (oldest !== undefined) {
    await deleteJournal(oldest.file);
    return oldest.workspaceDir;
  }
  const own = readJournal(ownJournal);
  if (own.turns.length <= 1) {
    return null;
  }
  await saveJournal(ownJournal, { ...own, turns: own.turns.slice(1) });
  return path.dirname(path.dirname(ownJournal));
}

async function keepOnly(file: string, journal: Journal): Promise<void> {
  if (isEmptyJournal(journal)) {
    await deleteJournal(file);
  } else {
    await saveJournal(file, journal);
  }
}

/** Frees what no journal needs any more, and returns the size that is left. */
async function prune(
  workspaceDir: string,
  limits: CleanUpLimits,
): Promise<number> {
  const turns = (await listJournals(workspaceDir)).flatMap(
    ({ file }) => readJournal(file).turns,
  );
  const repos = new Set(
    turns.flatMap(({ calls, undo }) =>
      [...calls, ...(undo === null ? [] : [undo])].flatMap(({ trees }) =>
        trees.map(({ repo }) => repo),
      ),
    ),
  );
  for (const repoDir of await listFolders(reposDir(workspaceDir))) {
    for (const index of await listIndexes(repoDir)) {
      // Left behind by a CLI that was killed.
      if (await isOlderThan(index, limits.maxAgeMs)) {
        await rm(index, { force: true });
      }
    }
    const repo = [...repos].find(
      (candidate) => fileNameFor(candidate) === path.basename(repoDir),
    );
    const isInUse =
      repo !== undefined || (await listIndexes(repoDir)).length > 0;
    try {
      if (isInUse) {
        await pruneShadowRepo({
          dir: repoDir,
          keep:
            repo === undefined
              ? []
              : turns.flatMap((turn) => treesOf(turn, repo)),
          graceMs: limits.graceMs,
        });
      } else if (await isOlderThan(repoDir, limits.graceMs)) {
        await rm(repoDir, { recursive: true, force: true });
      }
    } catch {
      // Damaged, or being changed right now: the next clean-up tries again.
    }
  }
  return sizeOf(workspaceDir);
}

async function isOlderThan(file: string, ageMs: number): Promise<boolean> {
  const stats = await stat(file).catch(() => null);
  return stats !== null && stats.mtimeMs <= Date.now() - ageMs;
}

async function listFolders(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => path.join(dir, name));
}

async function sizeOf(dir: string): Promise<number> {
  const names = await readdir(dir, { recursive: true }).catch(() => []);
  let size = 0;
  for (const name of names) {
    const stats = await lstat(path.join(dir, name)).catch(() => null);
    size += stats === null ? 0 : Math.max(stats.blocks * 512, stats.size);
  }
  return size;
}

function total(sizes: ReadonlyMap<string, number>): number {
  return [...sizes.values()].reduce((sum, size) => sum + size, 0);
}
