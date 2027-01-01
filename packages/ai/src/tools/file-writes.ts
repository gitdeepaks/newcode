import { randomUUID } from "node:crypto";
import { constants, realpathSync, type Stats } from "node:fs";
import {
  access,
  chmod,
  chown,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { isHiddenFile } from "../sandbox/hidden-files";
import { SECRET_MARK } from "../sandbox/secret-marks";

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
 * or the new, never part of either. The new file takes the old one's place,
 * with its permissions, owner and group. Other hard links keep the old
 * content.
 *
 * Where that isn't possible, such as in a read-only folder or for a file
 * someone else owns, an existing file is written in place instead, which a
 * crash can cut short.
 *
 * `newFilePermissions` are for a file that doesn't exist yet.
 */
export async function replaceFile(
  filePath: string,
  content: string | Uint8Array,
  newFilePermissions?: number,
): Promise<void> {
  const existing = await statOrNull(filePath);
  if (existing !== null) {
    // Taking a file's place needs no permission to write to it.
    await access(filePath, constants.W_OK);
  }
  try {
    await swapIn(filePath, content, existing, newFilePermissions);
  } catch (error) {
    if (existing === null || !hasCode(error, SWAP_REFUSED)) {
      throw error;
    }
    // It is a real path: if it is a link by now, a command just made that.
    await writeFile(filePath, content, {
      flag: constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW,
    });
  }
}

/** A read-only folder or disk, another owner's file, or a mounted file. */
const SWAP_REFUSED = ["EACCES", "EPERM", "EROFS", "EBUSY"];

async function swapIn(
  filePath: string,
  content: string | Uint8Array,
  existing: Stats | null,
  newFilePermissions: number | undefined,
): Promise<void> {
  const permissions =
    existing === null ? newFilePermissions : existing.mode & 0o7777;
  const isSecret =
    isHiddenFile(filePath) || ((permissions ?? 0) & SECRET_MARK) !== 0;
  // In the same folder, because a rename can't cross file systems.
  const temporary = path.join(
    path.dirname(filePath),
    // The sandbox knows a secret by its name, also while it is written.
    `${isSecret ? ".env" : ""}.newcode-${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporary, content, {
      flag: "wx",
      // Never readable by more people than the file it replaces.
      ...(permissions === undefined ? {} : { mode: permissions & 0o700 }),
    });
    if (existing !== null) {
      const { uid, gid } = await stat(temporary);
      if (uid !== existing.uid || gid !== existing.gid) {
        await chown(temporary, existing.uid, existing.gid);
      }
    }
    if (permissions !== undefined) {
      await chmod(temporary, permissions);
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
    if (hasCode(error, ["ENOENT"])) {
      return filePath;
    }
    throw error;
  }
}

async function statOrNull(filePath: string): Promise<Stats | null> {
  try {
    return await stat(filePath);
  } catch (error) {
    if (hasCode(error, ["ENOENT"])) {
      return null;
    }
    throw error;
  }
}

function hasCode(error: unknown, codes: readonly string[]): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    codes.includes(error.code)
  );
}
