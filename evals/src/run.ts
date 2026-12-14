import { existsSync } from "node:fs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { withoutGitEnv } from "@newcode/shared";
import {
  type CodingModelId,
  type CodingModelProvider,
  codingModelIdSchema,
  getCodingModel,
} from "newcode-ai";
import { z } from "zod";
import { evaluateTask, type TaskResult } from "./evaluate";
import {
  formatDuration,
  formatRunReport,
  type ModelRun,
  RESULTS_HEADER,
} from "./report";
import { loadTasks } from "./task";

/**
 * The cheap model every run uses unless told otherwise. Fixed so runs stay
 * comparable; Sonnet runs only at the D1.5 baseline and the D2/D4/D8/D12
 * checkpoints (`docs/next_level.md`, Day 1.5).
 */
const DEFAULT_EVAL_MODEL_ID = "claude-haiku-5-5" satisfies CodingModelId;

const REPO_ROOT = join(import.meta.dir, "..", "..");
const RESULTS_PATH = join(REPO_ROOT, "docs", "results.md");
const RAW_RUNS_DIR = join(REPO_ROOT, "evals", ".runs");

const USAGE = `Usage: bun run eval [options]

  --model <id>              Model to run; repeat for several (default ${DEFAULT_EVAL_MODEL_ID})
  --task <id>               Task to run; repeat for several (default: all)
  --checks <on|off>         Whether the project's checks run when the agent stops;
                            repeat to compare both (default on)
  --runs <n>                How often to run each task (default 1)
  --max-output-tokens <n>   Output-token limit (default: each model's own, as the product uses)
  --no-append               Print results without appending to docs/results.md
  --help                    Show this help`;

const argsSchema = z.object({
  model: z.array(codingModelIdSchema).default([DEFAULT_EVAL_MODEL_ID]),
  task: z.array(z.string().min(1)).default([]),
  checks: z.array(z.enum(["on", "off"])).default(["on"]),
  runs: z.coerce.number().int().positive().default(1),
  "max-output-tokens": z.coerce.number().int().positive().optional(),
  "no-append": z.boolean().default(false),
  help: z.boolean().default(false),
});

async function main(): Promise<number> {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      model: { type: "string", multiple: true },
      task: { type: "string", multiple: true },
      checks: { type: "string", multiple: true },
      runs: { type: "string" },
      "max-output-tokens": { type: "string" },
      "no-append": { type: "boolean" },
      help: { type: "boolean" },
    },
    strict: true,
  });
  const parsedArgs = argsSchema.safeParse(values);
  if (!parsedArgs.success) {
    console.error(`${z.prettifyError(parsedArgs.error)}\n\n${USAGE}`);
    return 2;
  }
  const args = parsedArgs.data;
  if (args.help) {
    console.log(USAGE);
    return 0;
  }

  const loaded = await loadTasks();
  if (!loaded.ok) {
    console.error(`Invalid eval tasks:\n${loaded.error.join("\n")}`);
    return 1;
  }
  const unknownTasks = args.task.filter(
    (id) => !loaded.value.some((task) => task.id === id),
  );
  if (unknownTasks.length > 0) {
    console.error(`Unknown task: ${unknownTasks.join(", ")}`);
    return 2;
  }
  const tasks =
    args.task.length === 0
      ? loaded.value
      : loaded.value.filter((task) => args.task.includes(task.id));

  const missingKeys = missingApiKeys(args.model);
  if (missingKeys.length > 0) {
    console.error(
      `Set ${missingKeys.join(" and ")} (the root .env is loaded).`,
    );
    return 1;
  }

  const runs: ModelRun[] = [];
  for (const modelId of args.model) {
    const maxOutputTokens =
      args["max-output-tokens"] ??
      getCodingModel(modelId).limits.maxOutputTokens;
    const settings = args.checks.map((checks) => ({
      checks,
      results: [] as TaskResult[],
    }));
    for (const task of tasks) {
      for (let run = 1; run <= args.runs; run += 1) {
        // Taking turns, so a slow hour at the provider hits both settings.
        for (const { checks, results } of settings) {
          console.log(`${modelId} · checks ${checks} · ${task.id} · ${run} …`);
          const result = await evaluateTask({
            task,
            modelId,
            maxOutputTokens,
            runsChecks: checks === "on",
          });
          results.push(result);
          console.log(`  ${describeResult(result)}`);
        }
      }
    }
    runs.push(
      ...settings.map(({ checks, results }) => ({
        modelId,
        checks,
        pricing: getCodingModel(modelId).pricing,
        maxOutputTokens,
        tasks: results,
      })),
    );
  }

  const startedAt = new Date();
  const section = formatRunReport({
    date: startedAt.toISOString().slice(0, 10),
    commit: await currentCommit(),
    command: ["bun run eval", ...Bun.argv.slice(2)].join(" "),
    runs,
  });
  console.log(`\n${section}`);

  await mkdir(RAW_RUNS_DIR, { recursive: true });
  const rawPath = join(RAW_RUNS_DIR, `${startedAt.toISOString()}.json`);
  await writeFile(rawPath, `${JSON.stringify(runs, null, 2)}\n`);
  console.log(`Raw results: ${rawPath}`);

  if (!args["no-append"]) {
    if (!existsSync(RESULTS_PATH)) {
      await writeFile(RESULTS_PATH, RESULTS_HEADER);
    }
    await appendFile(RESULTS_PATH, `\n${section}`);
    console.log(`Appended to ${RESULTS_PATH}`);
  }
  return 0;
}

function describeResult(result: TaskResult): string {
  const requests = new Set(result.requests.map((record) => record.request));
  const parts = [
    result.passed ? "pass" : "fail",
    `${requests.size} requests`,
    `${result.toolCalls.length} tool calls`,
    `${result.questions.length} permission questions`,
    formatDuration(result.wallTimeMs),
  ];
  if (result.error !== null) {
    parts.push(`${result.error.kind}: ${result.error.message}`);
  }
  return parts.join(" · ");
}

function missingApiKeys(modelIds: CodingModelId[]): string[] {
  const providers = new Set(
    modelIds.map((modelId) => getCodingModel(modelId).provider),
  );
  return [...providers]
    .map(apiKeyName)
    .filter((name) => process.env[name] === undefined);
}

function apiKeyName(provider: CodingModelProvider): string {
  switch (provider) {
    case "anthropic":
      return "ANTHROPIC_API_KEY";
    case "openai":
      return "OPENAI_API_KEY";
  }
}

async function currentCommit(): Promise<string> {
  const sha = await gitOutput(["rev-parse", "--short", "HEAD"]);
  // The results file itself changes between runs; it doesn't change the code.
  const status = await gitOutput([
    "status",
    "--porcelain",
    "--",
    ".",
    ":!docs/results.md",
  ]);
  return status === "" ? sha : `${sha}-dirty`;
}

async function gitOutput(args: string[]): Promise<string> {
  const proc = Bun.spawn({
    cmd: ["git", ...args],
    cwd: REPO_ROOT,
    env: withoutGitEnv(),
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stdout] = await Promise.all([
    new Response(proc.stdout).text(),
    proc.exited,
  ]);
  return stdout.trim();
}

process.exitCode = await main();
