import type { Result } from "./edit-engine";

/**
 * Why an edit must wait: the model never read the file, it changed since, or
 * the model is being shown it but made this call before it could see it.
 */
export type StaleRead = "unread" | "changed" | "shown";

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
  /**
   * A refusal gives the model the file. That counts as read only from its
   * next request on: other calls of the same step were made without it.
   */
  show(realPath: string, content: string): void;
  /** The model is about to be sent the results so far. */
  startRequest(): void;
  forget(realPath: string): void;
  check(realPath: string, content: string): Result<undefined, StaleRead>;
};

export function createFileReads(): FileReads {
  const seen = new Map<string, bigint | number>();
  const shown = new Map<string, bigint | number>();
  return {
    saw(realPath, content) {
      shown.delete(realPath);
      seen.set(realPath, Bun.hash(content));
    },
    show(realPath, content) {
      shown.set(realPath, Bun.hash(content));
    },
    startRequest() {
      for (const [realPath, hash] of shown) {
        seen.set(realPath, hash);
      }
      shown.clear();
    },
    forget(realPath) {
      shown.delete(realPath);
      seen.delete(realPath);
    },
    check(realPath, content) {
      const hash = Bun.hash(content);
      if (shown.get(realPath) === hash) {
        return { ok: false, error: "shown" };
      }
      const known = seen.get(realPath);
      if (known === undefined) {
        return { ok: false, error: "unread" };
      }
      return known === hash
        ? { ok: true, value: undefined }
        : { ok: false, error: "changed" };
    },
  };
}
