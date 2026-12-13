import { join } from "node:path";
import type { CodingModelId } from "newcode-ai";
import { type AgentRun, runAgent } from "./run-agent";
import { type ScoreResult, scoreTask } from "./score";
import type { EvalTask } from "./task";
import { prepareWorkdir, removeWorkdir } from "./workdir";

export type TaskResult = AgentRun & {
  taskId: string;
  /** The task's own test command decides a pass, not the agent's claims. */
  passed: boolean;
  score: ScoreResult;
  wallTimeMs: number;
};

/** Runs one task in a fresh temp dir, scores it, and deletes the dir. */
export async function evaluateTask({
  task,
  modelId,
  maxOutputTokens,
  runsChecks,
}: {
  task: EvalTask;
  modelId: CodingModelId;
  maxOutputTokens: number;
  runsChecks: boolean;
}): Promise<TaskResult> {
  const workDir = await prepareWorkdir(task);
  const startedAt = performance.now();
  try {
    const run = await runAgent({
      task,
      workDir,
      modelId,
      maxOutputTokens,
      runsChecks,
    });
    if (task.answerFile !== undefined && run.finalText !== null) {
      await Bun.write(join(workDir, task.answerFile), run.finalText);
    }
    const score = await scoreTask(task, workDir);
    return {
      ...run,
      taskId: task.id,
      passed: score.passed,
      score,
      wallTimeMs: Math.round(performance.now() - startedAt),
    };
  } finally {
    await removeWorkdir(workDir);
  }
}
