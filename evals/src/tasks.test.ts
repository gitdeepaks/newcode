import { describe, expect, test } from "bun:test";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { scoreTask } from "./score";
import { type EvalTask, loadTasks } from "./task";
import { prepareWorkdir, removeWorkdir } from "./workdir";

const loaded = await loadTasks();
const tasks: EvalTask[] = loaded.ok ? loaded.value : [];

test("every shipped task loads", () => {
  expect(loaded).toMatchObject({ ok: true });
  expect(tasks.map((task) => task.id)).toEqual([
    "config-question",
    "fix-failing-test",
    "long-file",
    "move-module",
    "multi-turn",
    "rename-across-files",
    "shapes-perimeter",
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
  });

  test("passes with its reference solution", async () => {
    expect(task.solutionDir).not.toBeNull();
    const workDir = await prepareWorkdir(task);
    try {
      if (task.solutionDir !== null) {
        await cp(task.solutionDir, workDir, { recursive: true, force: true });
        await Promise.all(
          task.solutionDeletes.map((path) => rm(join(workDir, path))),
        );
      }
      const score = await scoreTask(task, workDir);
      expect(score.outputTail).not.toContain("(fail)");
      expect(score.passed).toBe(true);
    } finally {
      await removeWorkdir(workDir);
    }
  });
});
