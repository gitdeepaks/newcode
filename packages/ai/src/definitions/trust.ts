import type { LoadedCommand } from "./load-commands";
import type { TemplatePart } from "./template";

/** Whether the user has said yes to a file as it is now (ADR-0020). */
export type CommandTrust =
  /** The user's own file, which needs no yes. */
  | "own"
  | "trusted"
  | "new"
  /** Another text of it was approved. */
  | "changed";

export type TrustAnswer = "always" | "session" | "no";

/**
 * A command that may be sent. Only `allowCommand` makes one, and what builds
 * a message takes no other, so that a project's file can't get there unread.
 */
class Trusted {
  readonly #command: LoadedCommand;

  constructor(command: LoadedCommand) {
    this.#command = command;
  }

  get template(): readonly TemplatePart[] {
    return this.#command.template;
  }
}
export type TrustedCommand = Trusted;

/** `digests` are those of the texts that were approved at the file's path. */
export function trustOf(
  { source, digest }: LoadedCommand,
  digests: readonly string[],
): CommandTrust {
  if (source === "user") {
    return "own";
  }
  if (digests.includes(digest)) {
    return "trusted";
  }
  return digests.length === 0 ? "new" : "changed";
}

/**
 * Asks about a project's file, unless its text was approved before. The
 * command that comes back is the one that was shown: the file isn't read
 * again, so it can't be swapped in between.
 */
export async function allowCommand(
  command: LoadedCommand,
  {
    digests,
    ask,
  }: {
    digests: readonly string[];
    /** Null when nobody can answer, also under `--yolo`. */
    ask:
      | ((
          command: LoadedCommand,
          trust: "new" | "changed",
        ) => Promise<TrustAnswer>)
      | null;
  },
): Promise<
  | {
      ok: true;
      command: TrustedCommand;
      /** What the user said, for the caller to keep. Null if not asked. */
      answer: Exclude<TrustAnswer, "no"> | null;
    }
  | { ok: false; reason: "refused" | "nobody_to_ask" }
> {
  const trust = trustOf(command, digests);
  if (trust === "own" || trust === "trusted") {
    return { ok: true, command: new Trusted(command), answer: null };
  }
  if (ask === null) {
    return { ok: false, reason: "nobody_to_ask" };
  }
  const answer = await ask(command, trust);
  return answer === "no"
    ? { ok: false, reason: "refused" }
    : { ok: true, command: new Trusted(command), answer };
}
