import {
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** What stops the other file, and not the writing itself, as a full disk. */
const NO_ROOM_BESIDE_IT = new Set(["EACCES", "EPERM", "EBUSY", "EROFS"]);

/**
 * Writes a file of the user's beside the old one and puts it in its place, so
 * that a kill or a full disk leaves the old one whole. Where nothing can be put
 * beside it, as for a single file mounted into a container, it writes the file.
 */
export function replaceFile(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  const { target, mode } = existing(file);
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, text, { mode });
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    if (
      error instanceof Error &&
      "code" in error &&
      typeof error.code === "string" &&
      NO_ROOM_BESIDE_IT.has(error.code)
    ) {
      writeFileSync(target, text);
      return;
    }
    throw error;
  }
}

/** Where the file really is, which a link in a home folder may only name. */
function existing(file: string): { target: string; mode: number } {
  try {
    const target = realpathSync(file);
    return { target, mode: statSync(target).mode & 0o777 };
  } catch {
    return { target: file, mode: 0o644 };
  }
}
