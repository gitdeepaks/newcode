import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { chmod, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/** The last change queued for each file, settled or not. */
const lastChanges = new Map<string, Promise<void>>();

/**
 * Runs `change` once every earlier change to the same file has finished, so a
 * change that reads, then writes, can't lose another's update. `change` gets
 * the file's real path: links to one file share one queue.
 *
 * This covers one process. Another program, `bash` included, can still write
 * in between.
 */
export async function changeFile<T>(
  filePath: string,
  change: (realPath: string) => Promise<T>,
): Promise<T> {
  const target = realPathOf(filePath);
  const earlier = lastChanges.get(target) ?? Promise.resolve();
  const result = earlier.then(() => change(target));
  const settled = result.then(ignore, ignore);
  lastChanges.set(target, settled);
  try {
    return await result;
  } finally {
    if (lastChanges.get(target) === settled) {
      lastChanges.delete(target);
    }
  }
}

/**
 * Writes a whole file in one step: readers, and a crash, see the old content
 * or the new, never part of either. Keeps the file's permissions.
 *
 * The new file takes the old one's place, so the folder must be writable and
 * other hard links keep the old content.
 */
export async function replaceFile(
  filePath: string,
  content: string,
): Promise<void> {
  const mode = await permissionsOf(filePath);
  // In the same folder, because a rename can't cross file systems.
  const temporary = path.join(
    path.dirname(filePath),
    `.newcode-${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporary, content, {
      encoding: "utf8",
      flag: "wx",
      ...(mode === null ? {} : { mode }),
    });
    if (mode !== null) {
      // Creating a file applies the umask, which may have taken some away.
      await chmod(temporary, mode);
    }
    await rename(temporary, filePath);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

function ignore() {}

function realPathOf(filePath: string): string {
  try {
    return realpathSync(filePath);
  } catch (error) {
    if (isMissing(error)) {
      return filePath;
    }
    throw error;
  }
}

/** A file's permission bits; null when there is no file yet. */
async function permissionsOf(filePath: string): Promise<number | null> {
  try {
    return (await stat(filePath)).mode & 0o7777;
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
