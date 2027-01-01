import { constants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { hasSecretMark } from "../sandbox/secret-files";

export type ReadTextResult =
  | {
      ok: true;
      text: string;
      /** SHA-256 of its bytes, also of those that `text` leaves out. */
      digest: string;
    }
  | {
      ok: false;
      kind:
        | "not_found"
        | "outside"
        | "private"
        | "not_a_file"
        | "too_large"
        | "not_text"
        | "unreadable";
    };

const failed = (kind: Extract<ReadTextResult, { ok: false }>["kind"]) =>
  ({ ok: false, kind }) as const;

/** Whether a real path is a folder, or in it. */
export function isWithin(folder: string, file: string): boolean {
  const steps = path.relative(folder, file);
  return steps.split(path.sep)[0] !== ".." && !path.isAbsolute(steps);
}

/**
 * The text of a file that is really in `root`, wherever links lead. Never
 * throws, and never waits for a pipe or reads more than `maxBytes`.
 */
export async function readTextWithin({
  root,
  file,
  maxBytes,
  isPrivate = () => false,
}: {
  root: string;
  file: string;
  maxBytes: number;
  /** Asked with the real path of a file that is inside. */
  isPrivate?: (realFile: string) => boolean;
}): Promise<ReadTextResult> {
  try {
    const realRoot = await realpath(root);
    // By its name first, or it would tell which files there are outside.
    if (!isWithin(root, file) && !isWithin(realRoot, file)) {
      return failed("outside");
    }
    // Opening a pipe waits until someone writes to it, and Bun 1.3.3 opens a
    // file to find its real path.
    if (!(await stat(file)).isFile()) {
      return failed("not_a_file");
    }
    const realFile = await realpath(file);
    if (!isWithin(realRoot, realFile)) {
      return failed("outside");
    }
    if (isPrivate(realFile)) {
      return failed("private");
    }
    // Again for the open, in case it was replaced since.
    const handle = await open(
      realFile,
      constants.O_RDONLY | constants.O_NONBLOCK,
    );
    try {
      const info = await handle.stat();
      if (!info.isFile()) {
        return failed("not_a_file");
      }
      // A secret that a command gave another name.
      if (hasSecretMark(info)) {
        return failed("private");
      }
      // One more than allowed shows that there is more.
      const buffer = Buffer.alloc(maxBytes + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(
          buffer,
          length,
          buffer.length - length,
        );
        if (bytesRead === 0) {
          break;
        }
        length += bytesRead;
      }
      return length > maxBytes
        ? failed("too_large")
        : decode(buffer.subarray(0, length));
    } finally {
      await handle.close();
    }
  } catch (error) {
    return failed(isMissing(error) ? "not_found" : "unreadable");
  }
}

function decode(bytes: Uint8Array): ReadTextResult {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.includes("\0")
      ? failed("not_text")
      : {
          ok: true,
          text,
          digest: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
        };
  } catch {
    return failed("not_text");
  }
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}
