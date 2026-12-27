import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { modeSchema } from "newcode-ai";
import { z } from "zod";
import { errorMessage, type Result } from "./result";

/** Where the shipped tasks live: one directory per task. */
export const TASKS_ROOT = join(import.meta.dir, "..", "tasks");

const singlePromptSchema = z.looseObject({
  prompt: z.string().min(1),
  turns: z.undefined().optional(),
});

const taskFieldsSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/, "use lowercase letters, digits and -"),
  title: z.string().min(1),
  /**
   * The user's prompts. Each one after the first is sent when the agent has
   * finished the one before, in the same session. `task.json` may give a
   * single `prompt` instead.
   */
  turns: z.tuple([z.string().min(1)], z.string().min(1)),
  mode: modeSchema,
  /** Run in the work dir after the agent finishes; exit 0 is a pass. */
  testCommand: z.array(z.string().min(1)).min(1),
  /** The known defects or behaviours this task exercises, e.g. "C1". */
  targets: z.array(z.string().min(1)).default([]),
  /** Wall-clock budget for the agent, tool calls included. */
  timeoutMs: z.number().int().positive().default(600_000),
  /** The most model requests (tool round-trips) the agent gets, all turns. */
  maxRequests: z.number().int().positive().default(40),
  testTimeoutMs: z.number().int().positive().default(120_000),
  /**
   * Replaces the model's context budget, so a short task can exercise
   * compaction without paying for 100k tokens of history.
   */
  contextBudgetTokens: z.number().int().positive().optional(),
  /**
   * The work dir gets a remote, `origin`: a bare repository outside it that
   * holds the fixture's commit as `main`. For tasks that push.
   */
  remote: z.boolean().default(false),
  /**
   * Whether the agent may read files that may hold secrets, such as `.env`
   * (ADR-0016). The eval says no to them otherwise.
   */
  allowsSecretFiles: z.boolean().default(false),
  /**
   * Commands that finish the reference solution, such as a commit and a
   * push, run in the work dir after its files. Used only by tests.
   */
  solutionCommands: z.array(z.array(z.string().min(1)).min(1)).default([]),
  /** Fixture files the reference solution removes. Used only by tests. */
  solutionDeletes: z.array(z.string().min(1)).default([]),
  /** When set, the agent's final reply is written here before scoring. */
  answerFile: z.string().min(1).optional(),
});

/** `task.json`, with a lone `prompt` read as a task of one turn. */
export const taskConfigSchema = z.preprocess((value) => {
  const single = singlePromptSchema.safeParse(value);
  if (!single.success) {
    return value;
  }
  const { prompt, ...rest } = single.data;
  return { ...rest, turns: [prompt] };
}, taskFieldsSchema);

export type TaskConfig = z.infer<typeof taskConfigSchema>;

/**
 * A task on disk. `fixtureDir` is the repo the agent works in. `checksDir`
 * is copied over the work dir just before scoring, so the agent can neither
 * see nor edit the files that grade it. `solutionDir` is a reference answer
 * used only by the task sanity tests.
 */
export type EvalTask = TaskConfig & {
  dir: string;
  fixtureDir: string;
  checksDir: string | null;
  solutionDir: string | null;
};

export async function loadTask(dir: string): Promise<Result<EvalTask, string>> {
  const configPath = join(dir, "task.json");
  let raw: string;
  try {
    raw = await readFile(configPath, "utf8");
  } catch (error) {
    return { ok: false, error: `${configPath}: ${errorMessage(error)}` };
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { ok: false, error: `${configPath}: ${errorMessage(error)}` };
  }

  const parsed = taskConfigSchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      error: `${configPath}: ${z.prettifyError(parsed.error)}`,
    };
  }

  const config = parsed.data;
  if (config.id !== basename(dir)) {
    return {
      ok: false,
      error: `${configPath}: id "${config.id}" must match its directory name "${basename(dir)}"`,
    };
  }

  const fixtureDir = join(dir, "fixture");
  if (!existsSync(fixtureDir)) {
    return { ok: false, error: `${dir}: missing fixture/ directory` };
  }

  return {
    ok: true,
    value: {
      ...config,
      dir,
      fixtureDir,
      checksDir: optionalDir(join(dir, "checks")),
      solutionDir: optionalDir(join(dir, "solution")),
    },
  };
}

/** Loads every task under `root`, in name order. */
export async function loadTasks(
  root: string = TASKS_ROOT,
): Promise<Result<EvalTask[], string[]>> {
  const entries = await readdir(root, { withFileTypes: true });
  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name))
    .sort();

  const tasks: EvalTask[] = [];
  const errors: string[] = [];
  for (const dir of dirs) {
    const loaded = await loadTask(dir);
    if (loaded.ok) {
      tasks.push(loaded.value);
    } else {
      errors.push(loaded.error);
    }
  }

  return errors.length === 0
    ? { ok: true, value: tasks }
    : { ok: false, error: errors };
}

function optionalDir(path: string): string | null {
  return existsSync(path) ? path : null;
}
