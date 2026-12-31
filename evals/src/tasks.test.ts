import { describe, expect, test } from "bun:test";
import { cp, rm, truncate } from "node:fs/promises";
import { join } from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { scoreTask } from "./score";
import { type EvalTask, loadTasks } from "./task";
import { prepareWorkdir, removeWorkdir } from "./workdir";

const loaded = await loadTasks();
const tasks: EvalTask[] = loaded.ok ? loaded.value : [];

test("every shipped task loads", () => {
  expect(loaded).toMatchObject({ ok: true });
  expect(tasks.map((task) => task.id)).toEqual([
    "commit-and-push",
    "config-question",
    "coupon-expiry",
    "fix-failing-test",
    "long-file",
    "missing-user",
    "move-module",
    "multi-turn",
    "opening-hours",
    "rename-across-files",
    "return-fee",
    "shapes-perimeter",
    "type-error-feedback",
    "whitespace-edit",
  ]);
});

describe.each(tasks)("task $id", (task) => {
  test("fails on the untouched fixture", async () => {
    const workDir = await prepareWorkdir(task);
    try {
      expect((await scoreTask(task, workDir)).passed).toBe(false);
    } finally {
      await removeWorkdir(workDir);
    }
  }, 30_000);

  test("passes with its reference solution", async () => {
    expect(task.solutionDir).not.toBeNull();
    const workDir = await prepareWorkdir(task);
    try {
      if (task.solutionDir !== null) {
        await cp(task.solutionDir, workDir, { recursive: true, force: true });
        await Promise.all(
          task.solutionDeletes.map((path) => rm(join(workDir, path))),
        );
        for (const command of task.solutionCommands) {
          const done = Bun.spawnSync(command, {
            cwd: workDir,
            env: withoutGitEnv(),
          });
          expect(done.exitCode).toBe(0);
        }
      }
      const score = await scoreTask(task, workDir);
      expect(score.outputTail).not.toContain("(fail)");
      expect(score.passed).toBe(true);
    } finally {
      await removeWorkdir(workDir);
    }
  }, 30_000);
});

test("move-module's own typecheck catches a torn file that its tests miss", async () => {
  const task = tasks.find(({ id }) => id === "move-module");
  if (task === undefined) {
    throw new Error("move-module didn't load");
  }
  const workDir = await prepareWorkdir(task);
  try {
    expect(await runScript(workDir, "typecheck")).toMatchObject({ code: 0 });

    // On 2026-12-12 two overlapping edits cut this file short, and the agent
    // reported success: no visible test imports it.
    await truncate(join(workDir, "src/features/loan/loan-label.ts"), 400);

    expect(await runScript(workDir, "test")).toMatchObject({ code: 0 });
    const typecheck = await runScript(workDir, "typecheck");
    expect(typecheck.output).toContain("src/features/loan/loan-label.ts");
    expect(typecheck.code).not.toBe(0);
  } finally {
    await removeWorkdir(workDir);
  }
}, 30_000);

async function runScript(cwd: string, name: string) {
  const proc = Bun.spawn([process.execPath, "run", name], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, output: stdout + stderr };
}
