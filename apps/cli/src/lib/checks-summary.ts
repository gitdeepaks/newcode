import type { UIMessage } from "ai";
import {
  type CheckRun,
  type Checks,
  checksIn,
  describeFailure,
  describeOrigin,
  formatCredits,
  messageMetadataSchema,
  nameFiles,
} from "newcode-ai";

/** Files named in the line, so it stays readable. */
const MAX_NAMED = 5;

export type ChecksLine = {
  tone: "passed" | "failed" | "unchecked";
  text: string;
  /** Variables newcode kept from a check that failed, as in `CheckRun`. */
  missingEnv?: string[] | undefined;
};

/**
 * The line under a reply that says what was checked. It comes from what the
 * commands did, not from what the model wrote. Null when no check was due.
 */
export function describeChecks(
  message: Pick<UIMessage, "metadata" | "parts">,
): ChecksLine | null {
  const last = checksIn(message.parts).at(-1);
  if (last === undefined) {
    return null;
  }
  const line = describeResult(last);
  const rounds = describeFixRounds(message);
  return rounds === null ? line : { ...line, text: `${line.text} ${rounds}` };
}

/** One result, without what came after it. */
export function describeResult(checks: Checks): ChecksLine {
  if (checks.notRun !== null) {
    return {
      tone: "unchecked",
      text: `! Not checked: ${WHY_NOT[checks.notRun]}.`,
    };
  }
  const { runs, missing, mayHaveMissed } = checks;
  const tone = toneOf(runs);
  const changes = runs.flatMap((run) =>
    run.changed.total === 0
      ? []
      : [
          `${nameCommand(run)} changed ${run.changed.total === 1 ? "1 file" : `${run.changed.total} files`}: ${nameFiles(run.changed, MAX_NAMED)} (/undo puts them back).`,
        ],
  );
  const kept = runs.flatMap(({ missingEnv }) =>
    missingEnv === undefined ? [] : [missingEnv],
  );
  return {
    tone,
    ...(kept.length === 0 ? {} : { missingEnv: [...new Set(kept.flat())] }),
    text: [
      `${heading(tone, runs)}: ${[...runs].sort(byImportance).map(describeRun).join(" · ")}.`,
      ...changes,
      ...(runs.every(({ changesKnown }) => changesKnown)
        ? []
        : ["Files the checks changed themselves couldn't be recorded."]),
      ...(missing.length === 0 ? [] : [`No ${orList(missing)} command found.`]),
      ...(mayHaveMissed
        ? [
            "Files changed with bash aren't recorded here, so some may be unchecked.",
          ]
        : []),
    ].join(" "),
  };
}

const WHY_NOT: Record<NonNullable<Checks["notRun"]>, string> = {
  "none-found": "no lint, typecheck or test command found",
  off: "checks are off for this project",
  "not-allowed": "you haven't allowed this project's checks yet",
  "text-only": "only text files changed",
  skipped: "you skipped the checks",
  stopped: "you stopped this turn",
  "cut-off": "the reply was cut off",
  error: "the turn ended with an error",
};

function toneOf(runs: readonly CheckRun[]): ChecksLine["tone"] {
  if (runs.some(({ outcome }) => outcome === "failed")) {
    return "failed";
  }
  return runs.every(({ outcome }) => outcome === "passed")
    ? "passed"
    : "unchecked";
}

function heading(tone: ChecksLine["tone"], runs: readonly CheckRun[]): string {
  switch (tone) {
    case "passed":
      return "✓ Checked";
    case "failed":
      return "✗ Check failed";
    case "unchecked":
      return runs.some(({ outcome }) => outcome === "passed")
        ? "! Not fully checked"
        : "! Not checked";
  }
}

const IMPORTANCE: readonly CheckRun["outcome"][] = [
  "failed",
  "timed-out",
  "no-time",
  "skipped",
  "not-installed",
  "no-tests",
  "passed",
];

function byImportance(a: CheckRun, b: CheckRun): number {
  return IMPORTANCE.indexOf(a.outcome) - IMPORTANCE.indexOf(b.outcome);
}

function describeRun(run: CheckRun): string {
  const name = nameCommand(run);
  switch (run.outcome) {
    case "passed":
      return run.tests === null
        ? `${name} passed`
        : `${name}: ${run.tests.passed} passed${run.tests.skipped === 0 ? "" : `, ${run.tests.skipped} skipped`}`;
    case "failed": {
      const failure = describeFailure(run);
      return `${name}${failure.startsWith("failed") ? "" : ":"} ${failure} (${describeOrigin(run)})`;
    }
    case "no-tests":
      return `${name} found no tests to run`;
    case "timed-out":
      return `${name} timed out after 2 minutes, not verified`;
    case "no-time":
      return `${name} not run, the time was up`;
    case "skipped":
      return `${name} skipped`;
    case "not-installed":
      return `${name} not run, a program it needs isn't installed`;
  }
}

function nameCommand({ command, folder }: CheckRun): string {
  return folder === "" ? command : `${command} (in ${folder})`;
}

/** How often the model went on from a failure, and what that cost. */
function describeFixRounds({
  parts,
  metadata,
}: Pick<UIMessage, "metadata" | "parts">): string | null {
  // A result nothing follows was sent back in vain: the server refused.
  const results = parts.flatMap((part, index) =>
    checksIn([part]).filter(
      ({ sentBack }) =>
        sentBack &&
        parts.slice(index + 1).some(({ type }) => type === "step-start"),
    ),
  );
  const first = results[0];
  if (first === undefined) {
    return null;
  }
  const rounds = `${results.length} fix ${results.length === 1 ? "round" : "rounds"}`;
  const total = messageMetadataSchema.safeParse(metadata).data?.sessionCredits;
  if (total === undefined || first.sessionCredits === null) {
    return `${rounds}.`;
  }
  const credits = Math.max(0, total - first.sessionCredits);
  return `${rounds} cost ${credits === 0 ? "less than 1 credit" : formatCredits(credits)}.`;
}

function orList(words: readonly string[]): string {
  return words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
}
