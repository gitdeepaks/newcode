import {
  type CodingModelConfig,
  type CodingModelId,
  usageCostUsd,
} from "newcode-ai";
import type { TaskResult } from "./evaluate";
import type { RequestRecord } from "./run-agent";

export type UsageTotals = {
  inputTokens: number;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
};

export type ModelRun = {
  modelId: CodingModelId;
  /** Whether the project's checks ran when the agent stopped. */
  checks: "on" | "off";
  pricing: CodingModelConfig["pricing"];
  maxOutputTokens: number;
  tasks: TaskResult[];
};

export type ModelRunSummary = {
  passed: number;
  total: number;
  usage: UsageTotals;
  costUsd: number;
  wallTimeMs: number;
  rateLimited: number;
  lengthStops: number;
};

export type RunReport = {
  date: string;
  commit: string;
  command: string;
  runs: ModelRun[];
};

/** Sums token usage over successful requests. A null count adds nothing. */
export function totalUsage(requests: RequestRecord[]): UsageTotals {
  const totals: UsageTotals = {
    inputTokens: 0,
    uncachedInputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
  };
  for (const record of requests) {
    totals.inputTokens = addKnown(totals.inputTokens, record.inputTokens);
    // A provider that reports no cache breakdown cached nothing, so all of
    // its input was uncached.
    totals.uncachedInputTokens = addKnown(
      totals.uncachedInputTokens,
      record.uncachedInputTokens === null
        ? record.inputTokens
        : record.uncachedInputTokens,
    );
    totals.cacheReadTokens = addKnown(
      totals.cacheReadTokens,
      record.cacheReadTokens,
    );
    totals.cacheWriteTokens = addKnown(
      totals.cacheWriteTokens,
      record.cacheWriteTokens,
    );
    totals.outputTokens = addKnown(totals.outputTokens, record.outputTokens);
  }
  return totals;
}

function addKnown(total: number, value: number | null): number {
  return value === null ? total : total + value;
}

/** Each request priced by itself: a long prompt costs more per token. */
function requestsCostUsd(
  pricing: CodingModelConfig["pricing"],
  requests: readonly RequestRecord[],
): number {
  return requests.reduce(
    (total, record) => total + costUsd(pricing, totalUsage([record])),
    0,
  );
}

/** One request's cost in USD, priced the way the product prices a session. */
export function costUsd(
  pricing: CodingModelConfig["pricing"],
  usage: UsageTotals,
): number {
  return usageCostUsd(pricing, {
    inputTokens: usage.inputTokens,
    cachedInputTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    outputTokens: usage.outputTokens,
  });
}

export function summarizeModelRun(run: ModelRun): ModelRunSummary {
  const requests = run.tasks.flatMap((task) => task.requests);
  const usage = totalUsage(requests);
  return {
    passed: run.tasks.filter((task) => task.passed).length,
    total: run.tasks.length,
    usage,
    costUsd:
      requestsCostUsd(run.pricing, requests) + compactionCostUsd(run.tasks),
    wallTimeMs: run.tasks.reduce((sum, task) => sum + task.wallTimeMs, 0),
    rateLimited: requests.filter((record) => record.outcome === "rate_limited")
      .length,
    lengthStops: requests.filter((record) => record.finishReason === "length")
      .length,
  };
}

function compactionCostUsd(tasks: readonly TaskResult[]): number {
  return tasks
    .flatMap((task) => task.compactions)
    .reduce(
      (total, { result }) =>
        result === null ? total : total + result.usage.costUsd,
      0,
    );
}

export const RESULTS_HEADER = `# Eval results

Measured results of the eval harness in \`evals/\` (see \`evals/README.md\`).
Each section is one \`bun run eval\` invocation, appended by the harness; do not
edit past sections.

- **Passed**: tasks whose own test command exited 0.
- **Uncached input**: input tokens billed at the full rate. Anthropic's
  default ITPM limit counts only these.
- **Cost**: uncached input at the input price, cache reads and cache writes at
  the model's cache prices (Anthropic: 0.1x and 1.25x input), and output.
- **429s**: rate-limited attempts. The harness waits for \`retry-after\` and
  retries (up to 4 attempts per request); the product fails the turn instead.
- **\`length\` stops**: model calls that hit the output-token limit.
- **Input / output remaining**: Anthropic's
  \`anthropic-ratelimit-input-tokens-remaining\` and
  \`anthropic-ratelimit-output-tokens-remaining\` response headers.
`;

/** One appended section of `docs/results.md`. */
export function formatRunReport(report: RunReport): string {
  const lines: string[] = [
    `## ${report.date} · \`${report.commit}\``,
    "",
    `Command: \`${report.command}\``,
    "",
    "| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |",
    "| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |",
  ];
  for (const run of report.runs) {
    const summary = summarizeModelRun(run);
    lines.push(
      `| ${run.modelId} | ${run.checks} | ${formatCount(run.maxOutputTokens)} | ${summary.passed}/${summary.total} (${formatPercent(summary.passed, summary.total)}) | ${formatCount(summary.usage.inputTokens)} | ${formatCount(summary.usage.uncachedInputTokens)} | ${formatCount(summary.usage.outputTokens)} | $${summary.costUsd.toFixed(2)} | ${formatDuration(summary.wallTimeMs)} | ${summary.rateLimited} | ${summary.lengthStops} |`,
    );
  }

  const isRepeated = report.runs.some(
    ({ tasks }) => new Set(tasks.map((t) => t.taskId)).size < tasks.length,
  );
  if (isRepeated) {
    // Every request of every run would be thousands of rows.
    lines.push("", ...formatTaskAverages(report.runs));
  } else {
    for (const run of report.runs) {
      lines.push("", ...formatModelDetails(run));
    }
  }

  return `${lines.join("\n")}\n`;
}

/** One row per task and setting, for tasks that ran several times. */
function formatTaskAverages(runs: readonly ModelRun[]): string[] {
  const lines = [
    "| Task | Model | Checks | Passed | First check failed | Fixed after it | Cost per run (USD) | Time per run |",
    "| ---- | ----- | ------ | ------ | ------------------ | -------------- | ------------------ | ------------ |",
  ];
  const taskIds = new Set(
    runs.flatMap(({ tasks }) => tasks.map(({ taskId }) => taskId)),
  );
  for (const taskId of taskIds) {
    for (const run of runs) {
      const tasks = run.tasks.filter((task) => task.taskId === taskId);
      const { passed, total, costUsd, wallTimeMs } = summarizeModelRun({
        ...run,
        tasks,
      });
      const sentBack = tasks.filter(({ checks }) => checks[0]?.sentBack);
      const fixed = sentBack.filter((task) => task.passed);
      lines.push(
        `| ${taskId} | ${run.modelId} | ${run.checks} | ${passed}/${total} (${formatPercent(passed, total)}) | ${run.checks === "on" ? sentBack.length : "-"} | ${run.checks === "on" ? fixed.length : "-"} | $${(costUsd / total).toFixed(4)} | ${formatDuration(wallTimeMs / total)} |`,
      );
    }
  }
  return lines;
}

function formatModelDetails(run: ModelRun): string[] {
  const lines: string[] = [
    `<details><summary>${run.modelId}, checks ${run.checks}, max output ${formatCount(run.maxOutputTokens)}: tasks and per-request data</summary>`,
    "",
    "| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | Checks | 429s | Wall time | Error |",
    "| ---- | ------ | ---------------------- | ------------------- | -------------------- | ------ | ---- | --------- | ----- |",
  ];
  for (const task of run.tasks) {
    const rateLimited = task.requests.filter(
      (record) => record.outcome === "rate_limited",
    ).length;
    const error =
      task.error === null ? "" : `${task.error.kind}: ${task.error.message}`;
    const failedToolCalls = task.toolCalls.filter(
      (call) => call.error !== null,
    ).length;
    const failedCompactions = task.compactions.filter(
      ({ result }) => result === null,
    ).length;
    lines.push(
      `| ${task.taskId} | ${task.passed ? "yes" : "no"} | ${requestCount(task.requests)} (${task.requests.length}) | ${task.toolCalls.length} (${failedToolCalls}) | ${task.compactions.length} (${failedCompactions}) | ${checksOf(task)} | ${rateLimited} | ${formatDuration(task.wallTimeMs)} | ${escapeCell(error)} |`,
    );
  }

  lines.push(
    "",
    "| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |",
    "| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |",
  );
  for (const task of run.tasks) {
    for (const record of task.requests) {
      const tools =
        record.step === null ? "" : toolsFor(task, record.request, record.step);
      lines.push(
        `| ${task.taskId} | ${record.request} | ${record.step ?? "-"} | ${record.attempt} | ${record.outcome} | ${record.finishReason ?? "-"} | ${formatOptional(record.inputTokens)} | ${formatOptional(record.uncachedInputTokens)} | ${formatOptional(record.cacheReadTokens)} | ${formatOptional(record.cacheWriteTokens)} | ${formatOptional(record.outputTokens)} | ${formatOptional(record.inputTokensRemaining)} | ${formatOptional(record.outputTokensRemaining)} | ${formatDuration(record.durationMs)} | ${tools} |`,
      );
    }
  }

  lines.push("", "</details>");
  return lines;
}

/** How checking the last turn ended, e.g. `passed, 1 fix round`. */
function checksOf({ checks }: TaskResult): string {
  const last = checks.at(-1);
  if (last === undefined) {
    return "-";
  }
  const rounds = checks.filter(({ sentBack }) => sentBack).length;
  const unsettled = last.runs.find(({ outcome }) => outcome !== "passed");
  return [
    last.notRun ?? unsettled?.outcome ?? "passed",
    ...(rounds === 0
      ? []
      : [`${rounds} fix ${rounds === 1 ? "round" : "rounds"}`]),
  ].join(", ");
}

/** The tool calls one model call made, e.g. `read_file, grep ✗`. */
function toolsFor(task: TaskResult, request: number, step: number): string {
  return task.toolCalls
    .filter((call) => call.request === request && call.step === step)
    .map((call) => (call.error === null ? call.name : `${call.name} ✗`))
    .join(", ");
}

function requestCount(requests: RequestRecord[]): number {
  return new Set(requests.map((record) => record.request)).size;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function formatOptional(value: number | null): string {
  return value === null ? "-" : formatCount(value);
}

function formatPercent(part: number, total: number): string {
  return total === 0 ? "0%" : `${Math.round((part / total) * 100)}%`;
}

export function formatDuration(ms: number): string {
  if (ms < 60_000) {
    return `${(ms / 1_000).toFixed(1)}s`;
  }
  const totalSeconds = Math.round(ms / 1_000);
  return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
}

function escapeCell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}
