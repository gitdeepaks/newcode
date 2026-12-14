import { z } from "zod";
import { fileListSchema } from "../checkpoints/undo-note";

/** In the order they run: a linter is the likeliest to change files. */
export const checkKinds = ["lint", "typecheck", "test"] as const;
export const checkKindSchema = z.enum(checkKinds);
export type CheckKind = z.infer<typeof checkKindSchema>;

/** The most of one command's output that is kept. */
export const MAX_CHECK_OUTPUT_CHARS = 8_000;

const countSchema = z.number().int().nonnegative();

export const checkRunSchema = z.object({
  kind: checkKindSchema,
  /** As a user would type it, e.g. `bun run test`. */
  command: z.string(),
  /** Where it ran, from the Workspace root; "" for the root itself. */
  folder: z.string(),
  outcome: z.enum([
    "passed",
    "failed",
    /** It ran, but found no test to run. */
    "no-tests",
    /** The time ran out during it. */
    "timed-out",
    /** The time ran out before it. */
    "no-time",
    /** The user pressed Esc during or before it. */
    "skipped",
    "not-installed",
  ]),
  /** Counted from its output; null when that shows no summary we know. */
  tests: z
    .object({ passed: countSchema, failed: countSchema, skipped: countSchema })
    .nullable(),
  /** Failed tests, or the errors a compiler or linter counted. */
  problems: countSchema.nullable(),
  /** Only for a failure: how the same command last went before it. */
  before: z
    .object({
      outcome: z.enum(["passed", "failed"]),
      problems: countSchema.nullable(),
    })
    .nullable(),
  /** Only for a failure: the useful part of what it printed. */
  output: z.string().max(MAX_CHECK_OUTPUT_CHARS),
  /**
   * Only for a failure: variables newcode kept from it that it seems to miss.
   * Empty if it isn't clear which. Results from before 2026-12-14 lack it.
   */
  missingEnv: z.array(z.string()).optional(),
  /** Files it changed, such as with `lint --fix`. */
  changed: fileListSchema,
  /** False when it may have changed files we couldn't see. */
  changesKnown: z.boolean(),
});
export type CheckRun = z.infer<typeof checkRunSchema>;

/**
 * What checking a turn's changes came to. The CLI adds it to the reply as a
 * `data-checks` part, so the user sees it, the server stores it, and the
 * model is told.
 */
export const checksSchema = z.object({
  runs: z.array(checkRunSchema),
  /** Kinds the project has no command for. */
  missing: z.array(checkKindSchema),
  /** Why nothing ran; null if something did. */
  notRun: z
    .enum([
      "none-found",
      /** The user chose Never for this project. */
      "off",
      /** Asked, but not answered. */
      "not-allowed",
      "text-only",
      "skipped",
      "stopped",
      "cut-off",
      "error",
    ])
    .nullable(),
  /** Whether `bash` may have changed files that nothing recorded. */
  mayHaveMissed: z.boolean(),
  /** Whether a failure went back to the model, which then carried on. */
  sentBack: z.boolean(),
  /** What the session had cost by then, to price the fix rounds after it. */
  sessionCredits: countSchema.nullable(),
});
export type Checks = z.infer<typeof checksSchema>;

/** A session's results so far, oldest first. */
export type CheckHistory = {
  earlierTurns: readonly Checks[];
  thisTurn: readonly Checks[];
};

/**
 * Finds a session's results in its messages. An undo puts files back, so
 * what was known before it no longer holds.
 */
export function checkHistory(
  messages: readonly {
    role: string;
    parts: readonly { type: string; data?: unknown }[];
  }[],
): CheckHistory {
  let earlierTurns: Checks[] = [];
  let thisTurn: Checks[] = [];
  for (const { role, parts } of messages) {
    if (role === "user") {
      earlierTurns = parts.some(({ type }) => type === "data-undo")
        ? []
        : [...earlierTurns, ...thisTurn];
      thisTurn = [];
    }
    thisTurn.push(...checksIn(parts));
  }
  return { earlierTurns, thisTurn };
}

/** The results in one message, oldest first. */
export function checksIn(
  parts: readonly { type: string; data?: unknown }[],
): Checks[] {
  return parts.flatMap((part) => {
    if (part.type !== "data-checks") {
      return [];
    }
    const checks = checksSchema.safeParse(part.data);
    return checks.success ? [checks.data] : [];
  });
}

/** How a command last went, before a failure of it now. */
export function lastResult(
  { command, folder }: Pick<CheckRun, "command" | "folder">,
  { earlierTurns, thisTurn }: CheckHistory,
): CheckRun["before"] {
  const resultsIn = (checks: readonly Checks[]) =>
    checks
      .flatMap(({ runs }) => runs)
      .flatMap((run) =>
        run.command === command &&
        run.folder === folder &&
        (run.outcome === "passed" || run.outcome === "failed")
          ? [{ outcome: run.outcome, problems: run.problems }]
          : [],
      );
  // An earlier failure in this turn says nothing: the agent had already
  // changed files by then. A pass does.
  const passed = resultsIn(thisTurn).findLast(
    ({ outcome }) => outcome === "passed",
  );
  return passed ?? resultsIn(earlierTurns).at(-1) ?? null;
}

/** Whether a failure is one from before the turn that got no worse. */
export function isOldFailure({ outcome, problems, before }: CheckRun): boolean {
  return (
    outcome === "failed" &&
    before?.outcome === "failed" &&
    problems !== null &&
    before.problems !== null &&
    problems <= before.problems
  );
}

/** `3 of 14 failed`, or the like, for a command that failed. */
export function describeFailure({ kind, tests, problems }: CheckRun): string {
  if (tests !== null && tests.failed > 0) {
    return `${tests.failed} of ${tests.passed + tests.failed} failed`;
  }
  if (problems !== null && problems > 0) {
    return `failed with ${countProblems(kind, problems)}`;
  }
  return "failed";
}

/** Whose failure it is, as far as that is known. */
export function describeOrigin({ kind, problems, before }: CheckRun): string {
  if (before === null) {
    return "may have been failing before this turn";
  }
  if (before.outcome === "passed") {
    return "new: it passed earlier in this session";
  }
  if (problems === null || before.problems === null || before.problems === 0) {
    return "it was already failing before this turn";
  }
  const old = Math.min(problems, before.problems);
  const already = `${countProblems(kind, old)} ${old === 1 ? "was" : "were"} already ${kind === "test" ? "failing" : "there"}`;
  return problems > before.problems
    ? `${problems - before.problems} new; ${already}`
    : already;
}

function countProblems(kind: CheckKind, count: number): string {
  const noun = kind === "test" ? "test" : "error";
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}
