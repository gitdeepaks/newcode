import { cp } from "node:fs/promises";
import type { EvalTask } from "./task";

export type ScoreResult = {
  passed: boolean;
  /** Null when the test command was killed (for example on timeout). */
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  /** The end of the test command's output, for reading a failure. */
  outputTail: string;
};

const OUTPUT_TAIL_CHARS = 2_000;

/**
 * Grades a work dir: copies the task's hidden checks over it, then runs the
 * task's test command. A task passes when that command exits 0.
 */
export async function scoreTask(
  task: EvalTask,
  workDir: string,
): Promise<ScoreResult> {
  if (task.checksDir !== null) {
    await cp(task.checksDir, workDir, { recursive: true, force: true });
  }

  const startedAt = performance.now();
  const proc = Bun.spawn({
    cmd: task.testCommand,
    cwd: workDir,
    env: scoringEnv(),
    stdout: "pipe",
    stderr: "pipe",
    timeout: task.testTimeoutMs,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, exited] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const durationMs = Math.round(performance.now() - startedAt);
  const timedOut = proc.signalCode !== null;
  const exitCode = timedOut ? null : exited;

  return {
    passed: exitCode === 0,
    exitCode,
    timedOut,
    durationMs,
    outputTail: `${stdout}${stderr}`.slice(-OUTPUT_TAIL_CHARS),
  };
}

// Fixture code never needs the harness's API keys, so it gets only what a
// test runner needs to start.
function scoringEnv(): Record<string, string> {
  const env: Record<string, string> = { NO_COLOR: "1" };
  for (const name of ["PATH", "HOME", "TMPDIR"]) {
    const value = process.env[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return env;
}
