import type { LoadedAgent } from "./load-agents";
import type { LoadedCommand } from "./load-commands";

/** Whether the user has said yes to a file as it is now (ADR-0020). */
export type FileTrust =
  /** The user's own file, which needs no yes. */
  | "own"
  | "trusted"
  | "new"
  /** Another text of it was approved. */
  | "changed";

export type TrustAnswer = "always" | "session" | "no";

type LoadedFile = LoadedCommand | LoadedAgent;

/**
 * A file that may be used. Only this module makes one, and what builds a
 * message or a request takes no other, so that a project's file can't get
 * there unread.
 */
class Trusted<File extends LoadedFile> {
  readonly #file: File;

  constructor(file: File) {
    this.#file = file;
  }

  get file(): File {
    return this.#file;
  }
}
export type TrustedCommand = Trusted<LoadedCommand>;
export type TrustedAgent = Trusted<LoadedAgent>;

/** `digests` are those of the texts that were approved at the file's path. */
export function trustOf(
  { source, digest }: LoadedFile,
  digests: readonly string[],
): FileTrust {
  if (source === "user") {
    return "own";
  }
  if (digests.includes(digest)) {
    return "trusted";
  }
  return digests.length === 0 ? "new" : "changed";
}

const isAllowed = (trust: FileTrust): trust is "own" | "trusted" =>
  trust === "own" || trust === "trusted";

/** Those that may be used without a question. */
export function trustedOnly<File extends LoadedFile>(
  files: readonly File[],
  digestsAt: (path: string) => readonly string[],
): Trusted<File>[] {
  return files
    .filter((file) => isAllowed(trustOf(file, digestsAt(file.path))))
    .map((file) => new Trusted(file));
}

/**
 * Asks about a project's file, unless its text was approved before. The one
 * that comes back is the one that was shown: the file isn't read again, so it
 * can't be swapped in between.
 */
export async function allowFile<File extends LoadedFile>(
  file: File,
  {
    digests,
    ask,
  }: {
    digests: readonly string[];
    /** Null when nobody can answer, also under `--yolo`. */
    ask:
      | ((file: File, trust: "new" | "changed") => Promise<TrustAnswer>)
      | null;
  },
): Promise<
  | {
      ok: true;
      trusted: Trusted<File>;
      /** What the user said, for the caller to keep. Null if not asked. */
      answer: Exclude<TrustAnswer, "no"> | null;
    }
  | { ok: false; reason: "refused" | "nobody_to_ask" }
> {
  const trust = trustOf(file, digests);
  if (isAllowed(trust)) {
    return { ok: true, trusted: new Trusted(file), answer: null };
  }
  if (ask === null) {
    return { ok: false, reason: "nobody_to_ask" };
  }
  const answer = await ask(file, trust);
  return answer === "no"
    ? { ok: false, reason: "refused" }
    : { ok: true, trusted: new Trusted(file), answer };
}
