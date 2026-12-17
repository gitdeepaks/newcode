import type { Result } from "./edit-engine";

/** Why an edit must wait for the model to read the file again. */
export type StaleRead = "unread" | "changed";

/**
 * What the model has seen of each file in a Session: what it read, and what
 * it wrote itself. An edit goes ahead only on a file as the model last saw
 * it, so it can't overwrite a change by the user, a formatter or `bash` that
 * it never saw.
 *
 * Kept by content, not by modification time: a save that changes nothing
 * doesn't make the model read again, and a change within the same
 * millisecond is still seen.
 */
export type FileReads = {
  /** The model has seen the file, by its real path, as `content`. */
  saw(realPath: string, content: string): void;
  forget(realPath: string): void;
  check(realPath: string, content: string): Result<undefined, StaleRead>;
};

export function createFileReads(): FileReads {
  const seen = new Map<string, bigint | number>();
  return {
    saw(realPath, content) {
      seen.set(realPath, Bun.hash(content));
    },
    forget(realPath) {
      seen.delete(realPath);
    },
    check(realPath, content) {
      const known = seen.get(realPath);
      if (known === undefined) {
        return { ok: false, error: "unread" };
      }
      return known === Bun.hash(content)
        ? { ok: true, value: undefined }
        : { ok: false, error: "changed" };
    },
  };
}
