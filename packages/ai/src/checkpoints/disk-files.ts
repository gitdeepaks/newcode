import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readlink,
  rm,
  rmdir,
  symlink,
} from "node:fs/promises";
import path from "node:path";
import { isHiddenFile } from "../sandbox/hidden-files";
import { hasSecretMark } from "../sandbox/secret-files";
import { PERMISSIONS, SECRET_MARK } from "../sandbox/secret-marks";
import { changeFile, replaceFile } from "../tools/file-writes";
import type { FileState } from "./shadow-repo";

/**
 * Whether the file on disk has the content, and the kind, that `state` says.
 * Of its permissions only "executable" counts, like in git. It reads the file itself: a snapshot can be out of date for
 * one that grew too big or can't be read.
 */
export async function isOnDisk(
  root: string,
  file: string,
  state: FileState,
): Promise<boolean> {
  const filePath = path.join(root, file);
  const stats = await lstat(filePath).catch(() => null);
  if (stats === null || state === null) {
    // A folder in its place still means that there is no such file.
    return state === null && (stats === null || stats.isDirectory());
  }
  if (await isBehindLink(root, file)) {
    return false;
  }
  if (stats.isSymbolicLink()) {
    return (
      state.mode === "120000" &&
      blobName(Buffer.from(await readlink(filePath)), state.oid) === state.oid
    );
  }
  if (!stats.isFile() || state.mode === "120000") {
    return false;
  }
  const isExecutable = (stats.mode & 0o100) !== 0;
  // Windows doesn't have the permission.
  if (
    process.platform !== "win32" &&
    isExecutable !== (state.mode === "100755")
  ) {
    return false;
  }
  const content = await readFile(filePath).catch(() => null);
  return content !== null && blobName(content, state.oid) === state.oid;
}

/**
 * Puts a file back, with the permissions it had. `left` is how the agent left
 * it: if someone changed the permissions since, those stay.
 */
export async function restoreFile(
  root: string,
  file: string,
  state: NonNullable<FileState>,
  content: Buffer,
  left: FileState,
): Promise<void> {
  const filePath = path.join(root, file);
  if (await isBehindLink(root, file)) {
    throw new Error(`${file} is behind a link now`);
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  const existing = await lstat(filePath).catch(() => null);
  if (existing !== null && (!existing.isFile() || state.mode === "120000")) {
    // Not recursive: a folder with something in it has to stay.
    await (existing.isDirectory() ? rmdir(filePath) : rm(filePath));
  }
  if (state.mode === "120000") {
    await symlink(content.toString("utf8"), filePath);
    return;
  }
  const current =
    existing?.isFile() === true ? existing.mode & PERMISSIONS : null;
  // The sandbox's mark goes with the content, so one that came with what the
  // agent put there goes again. Not by a secret's name: a snapshot doesn't see
  // a mark that was added while the content stayed the same.
  const isSecret =
    state.isSecret === true ||
    (existing !== null &&
      hasSecretMark(existing) &&
      (isHiddenFile(filePath) || left?.isSecret !== true));
  const mark = isSecret ? SECRET_MARK : 0;
  const permissions =
    current === null || left === null || current === permissionsOf(left)
      ? permissionsOf(state)
      : current;
  await changeFile(filePath, async (target) => {
    if (current !== null) {
      // The agent may have made it read-only.
      await chmod(target, permissions | mark | 0o200);
    }
    await replaceFile(target, content, permissions | mark);
    await chmod(target, permissions | mark);
  });
}

/** Deletes a file, and the folders that leaves empty. */
export async function removeFile(root: string, file: string): Promise<void> {
  const filePath = path.join(root, file);
  await rm(filePath);
  let folder = path.dirname(filePath);
  while (folder !== root && folder.startsWith(root)) {
    try {
      await rmdir(folder);
    } catch {
      return;
    }
    folder = path.dirname(folder);
  }
}

function permissionsOf(state: NonNullable<FileState>): number {
  return state.permissions ?? (state.mode === "100755" ? 0o755 : 0o644);
}

/** The name git gives a content, in the format `like` is in. */
function blobName(content: Buffer, like: string): string {
  return createHash(like.length === 40 ? "sha1" : "sha256")
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest("hex");
}

/** Whether a folder on the way is a link, which may lead anywhere. */
export async function isBehindLink(
  root: string,
  file: string,
): Promise<boolean> {
  let folder = root;
  for (const name of file.split("/").slice(0, -1)) {
    folder = path.join(folder, name);
    const stats = await lstat(folder).catch(() => null);
    if (stats === null || stats.isSymbolicLink()) {
      return stats !== null;
    }
  }
  return false;
}
