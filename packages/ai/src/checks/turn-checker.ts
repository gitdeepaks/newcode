import path from "node:path";
import type { Checkpoints } from "../checkpoints/checkpoints";
import { REBUILT_FOLDERS } from "../checkpoints/precious-files";
import { listFiles } from "../checkpoints/undo-note";
import type { Sandbox } from "../sandbox/sandbox";
import { type FoundCheck, findChecks } from "./find-checks";
import {
  countErrors,
  countTests,
  foundNoTests,
  usefulOutput,
} from "./read-output";
import {
  type CheckHistory,
  type CheckRun,
  type Checks,
  isOldFailure,
  lastResult,
} from "./result";
import { type CommandEnd, runCommand } from "./run-command";

/** For all of a round's commands together. */
export const CHECKS_TIME_LIMIT_MS = 2 * 60_000;
/** How often a failure goes back to the model in one turn. */
export const MAX_FIX_ROUNDS = 2;

const TEXT_FILE = /\.(?:md|txt)$/i;

/**
 * A package's file, which a project without a .gitignore has among its own.
 * The scripts of packages aren't the project's checks.
 */
const isDownloaded = (file: string) =>
  file.split("/").some((folder) => REBUILT_FOLDERS.includes(folder));

/** pytest's exit code for finding no test. */
const PYTEST_NO_TESTS = 5;

export type TurnEnd = "model" | "stopped" | "cut-off" | "error";

/**
 * Asks whether a project's checks may run. "not-now" is no answer: nothing
 * runs, and it is asked again next time.
 */
export type AllowChecks = (
  checks: readonly FoundCheck[],
  signal: AbortSignal,
) => Promise<"allow" | "deny" | "not-now">;

/**
 * Checks what a turn changed, with the project's own commands, each time the
 * model stops.
 */
export function createTurnChecker({
  workspaceRoot,
  checkpoints,
  allow,
  timeLimitMs = CHECKS_TIME_LIMIT_MS,
  getPassEnv = () => [],
  sandbox,
}: {
  workspaceRoot: string;
  /** Where the checks run (ADR-0017): they are the project's own code. */
  sandbox: Sandbox;
  checkpoints: Pick<Checkpoints, "recordCheck" | "turnChanges">;
  allow: AllowChecks;
  timeLimitMs?: number;
  /** Variables of the user's environment the checks may see, by name. */
  getPassEnv?: () => readonly string[];
}) {
  /** What the last result was about, so it isn't checked twice. */
  let checked = { turnId: "", version: 0 };

  async function runCheck(
    check: FoundCheck,
    endsAt: number,
    signal: AbortSignal,
    history: CheckHistory,
  ): Promise<CheckRun> {
    const base = {
      kind: check.kind,
      command: check.command,
      folder: check.folder,
      tests: null,
      problems: null,
      before: null,
      output: "",
      changed: listFiles([]),
      changesKnown: true,
    } satisfies Omit<CheckRun, "outcome">;
    if (signal.aborted) {
      return { ...base, outcome: "skipped" };
    }
    const timeoutMs = endsAt - Date.now();
    if (timeoutMs <= 0) {
      return { ...base, outcome: "no-time" };
    }
    const { result, changed, isComplete } = await checkpoints.recordCheck(() =>
      runCommand({
        argv: check.argv,
        cwd: path.join(workspaceRoot, check.folder),
        timeoutMs,
        signal,
        passEnv: getPassEnv(),
        sandbox,
      }),
    );
    const run: CheckRun = {
      ...base,
      ...readResult(check, result),
      changed: listFiles(changed),
      changesKnown: isComplete,
    };
    return run.outcome === "failed"
      ? { ...run, before: lastResult(run, history) }
      : run;
  }

  return {
    /**
     * Call it when a reply has ended for good. Null when there is nothing to
     * say: the turn changed no files, or none since the last result. With
     * `sentBack`, the model should carry on from the result.
     */
    async check({
      end,
      history,
      sessionCredits,
      signal,
      onRun = () => {},
    }: {
      end: TurnEnd;
      history: CheckHistory;
      sessionCredits: number | null;
      /** Aborted when the user skips the checks. */
      signal: AbortSignal;
      onRun?: (command: string) => void;
    }): Promise<Checks | null> {
      const { turnId, mayHaveMissed, version, ...changes } =
        await checkpoints.turnChanges();
      const files = changes.files.filter((file) => !isDownloaded(file));
      const isChecked =
        checked.turnId === turnId && checked.version === version;
      if (files.length === 0 || isChecked) {
        return null;
      }
      const nothing = (notRun: Checks["notRun"]): Checks => ({
        runs: [],
        missing: [],
        notRun,
        mayHaveMissed,
        sentBack: false,
        sessionCredits,
      });
      if (end !== "model") {
        return nothing(end);
      }
      if (files.every((file) => TEXT_FILE.test(file))) {
        return nothing("text-only");
      }
      const { checks, missing } = await findChecks(workspaceRoot, files);
      if (checks.length === 0) {
        return nothing("none-found");
      }
      const answer = await allow(checks, signal);
      if (signal.aborted) {
        return nothing("skipped");
      }
      if (answer !== "allow") {
        return nothing(answer === "deny" ? "off" : "not-allowed");
      }

      const endsAt = Date.now() + timeLimitMs;
      const runs: CheckRun[] = [];
      for (const check of checks) {
        onRun(check.command);
        runs.push(await runCheck(check, endsAt, signal, history));
      }
      // The checks' own changes need no check.
      checked = {
        turnId,
        version: (await checkpoints.turnChanges()).version,
      };
      return {
        runs,
        missing,
        notRun: null,
        mayHaveMissed,
        sentBack:
          !signal.aborted &&
          history.thisTurn.filter(({ sentBack }) => sentBack).length <
            MAX_FIX_ROUNDS &&
          runs.some((run) => run.outcome === "failed" && !isOldFailure(run)),
        sessionCredits,
      };
    },
  };
}

/** What a command's end says, going by its exit code and its own summary. */
function readResult(
  { kind, argv }: FoundCheck,
  result: CommandEnd,
): Pick<CheckRun, "outcome" | "tests" | "problems" | "output" | "missingEnv"> {
  if (result.ended !== "exited") {
    return { outcome: result.ended, tests: null, problems: null, output: "" };
  }
  const { exitCode, output, missing } = result;
  // A `check` script can run tests too, but is judged by its exit code.
  const tests = kind === "test" ? countTests(output) : null;
  if (kind === "test") {
    const ranNone = tests !== null && tests.passed === 0 && tests.failed === 0;
    const isPytest = argv.some((arg) => /(?:^|\/)pytest$/.test(arg));
    if (
      (tests === null && foundNoTests(output)) ||
      (exitCode === 0 && ranNone) ||
      (exitCode === PYTEST_NO_TESTS && isPytest)
    ) {
      return { outcome: "no-tests", tests, problems: null, output: "" };
    }
  }
  // A script can hide its exit code, as `jest || true` does.
  const hasFailed = exitCode !== 0 || (tests !== null && tests.failed > 0);
  if (!hasFailed) {
    return { outcome: "passed", tests, problems: null, output: "" };
  }
  const problems =
    tests !== null && tests.failed > 0 ? tests.failed : countErrors(output);
  return {
    outcome: "failed",
    tests,
    problems,
    output: usefulOutput(output),
    ...(missing === null ? {} : { missingEnv: missing }),
  };
}
