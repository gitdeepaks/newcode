import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  APICallError,
  type FinishReason,
  type ModelMessage,
  type ToolResultPart,
} from "ai";
import {
  type Checks,
  type CodingModelId,
  contextTokenBudget,
  getCodingModel,
  modelOutputOf,
  shouldCompact,
  type TokenUsage,
} from "newcode-ai";
import {
  type BackgroundCommands,
  type Checkpoints,
  createBackgroundCommands,
  createDiagnostics,
  createFileReads,
  createGuardedRunTool,
  createPermissions,
  createRepeatedCalls,
  createSandbox,
  createTurnChecker,
  type Diagnostics,
  discoverProjectContext,
  openCheckpoints,
  type PermissionRequest,
  type Sandbox,
} from "newcode-ai/client";
import {
  buildModelContext,
  type Compaction,
  checksMessage,
  compactedHistory,
  compactSession,
  createCodingAgent,
  estimateContextTokens,
} from "newcode-ai/server";
import { z } from "zod";
import { type EditCase, recordEditCases } from "./edit-cases";
import { errorMessage } from "./result";
import type { EvalTask } from "./task";

export type TaskRunError = {
  kind: "rate_limited" | "request_limit" | "timeout" | "api_error";
  message: string;
};

/**
 * One model call. A request (one tool round-trip) is usually one call, but
 * the agent's own loop adds a step, and so a call, whenever the SDK answers
 * every tool call itself, as it does for calls with invalid input.
 */
export type RequestRecord = {
  /** 1-based model request (tool round-trip) within the task. */
  request: number;
  /** 1-based step within the request; null for a failed attempt. */
  step: number | null;
  /** 1-based attempt; above 1 only after a 429. */
  attempt: number;
  outcome: "ok" | "rate_limited" | "error";
  finishReason: FinishReason | null;
  inputTokens: number | null;
  uncachedInputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  /** `anthropic-ratelimit-input-tokens-remaining`; null for other providers. */
  inputTokensRemaining: number | null;
  /** `anthropic-ratelimit-output-tokens-remaining`; null for other providers. */
  outputTokensRemaining: number | null;
  retryAfterSeconds: number | null;
  durationMs: number;
};

/** One tool call the agent made, and how it went. */
export type ToolCallRecord = {
  /** The model request whose reply made this call. */
  request: number;
  /** The step within that request. */
  step: number;
  name: string;
  /** The call's input as JSON, cut to {@link TOOL_INPUT_PREVIEW_CHARS}. */
  input: string;
  /** The error text sent back to the model; null on success. */
  error: string | null;
};

/** The parts of a tool call the harness reads. */
export type StepToolCall = {
  toolCallId: string;
  toolName: string;
  input: unknown;
};

/** The parts of an SDK step result the harness reads. */
export type StepView = {
  toolCalls: ReadonlyArray<StepToolCall | undefined>;
  response: { messages: readonly ModelMessage[] };
};

export type StepsSummary = {
  /** Every step's messages, in order; the history must carry all of them. */
  messages: ModelMessage[];
  /** Calls the SDK answered inside its loop, with the error text it sent. */
  answered: Array<{ step: number; call: StepToolCall; error: string | null }>;
  /** Calls still waiting for a result; the CLI runs these locally. */
  pending: Array<{ step: number; call: StepToolCall }>;
  /**
   * Whether the last step called tools. If it did and every call already has
   * a result, the CLI still sends the next request on its own
   * (`lastAssistantMessageIsCompleteWithToolCalls`); the turn ends only on a
   * step with no tool calls.
   */
  lastStepCalledTools: boolean;
};

/** One try at summarizing the older history. */
export type CompactionRecord = {
  /** The model request it ran before. */
  request: number;
  /** Null when the summary failed. */
  result: {
    modelId: CodingModelId;
    /** How many messages the summary replaced. */
    summarizedMessages: number;
    summary: string;
    usage: TokenUsage;
  } | null;
  error: string | null;
};

export type AgentRun = {
  /** The agent's last reply; null when the run ended in an error. */
  finalText: string | null;
  error: TaskRunError | null;
  requests: RequestRecord[];
  toolCalls: ToolCallRecord[];
  compactions: CompactionRecord[];
  /** What the project's checks came to, each time they ran. */
  checks: Checks[];
  /**
   * What a user would have been asked. The eval answers "once", and "no" to a
   * file that may hold secrets unless the task allows them.
   */
  questions: PermissionRequest["questions"][number][];
  /** Edits an exact matcher would have failed, for the edit engine's fixture. */
  editCases: EditCase[];
};

type CodingAgent = ReturnType<typeof createCodingAgent>;
type AgentStep = Awaited<
  Awaited<ReturnType<CodingAgent["stream"]>>["steps"]
>[number];
type Attempt =
  | { ok: true; steps: AgentStep[]; records: RequestRecord[] }
  | { ok: false; error: TaskRunError; records: RequestRecord[] };

// The product fails a turn on the first 429 (`maxRetries: 0`). The eval waits
// and retries instead, so a task can finish and every 429 gets counted.
const MAX_ATTEMPTS_PER_REQUEST = 4;
const DEFAULT_RETRY_AFTER_SECONDS = 30;
const MAX_RETRY_WAIT_SECONDS = 120;

// A request can hold up to 10 model calls (the agent's step limit), so cap
// the total too; a truncation loop would otherwise run up the bill.
const MAX_MODEL_CALLS_PER_TASK = 100;

const TOOL_INPUT_PREVIEW_CHARS = 200;

const jsonValueSchema = z.json();

/**
 * Runs the coding agent on a task the way the CLI does: each model request
 * ends at its tool calls, the tools run locally in the work dir, one at a
 * time, and the next request carries their results. Every request goes through the same context
 * step as the chat route, and what the agent changed is checked when it stops,
 * so the eval sees what users see.
 */
export async function runAgent(options: RunAgentOptions): Promise<AgentRun> {
  const dir = await mkdtemp(join(tmpdir(), "newcode-eval-checkpoints-"));
  const checkpoints = openCheckpoints({
    workspaceRoot: options.workDir,
    sessionId: options.task.id,
    dir,
  });
  const sandbox = createSandbox({
    workspace: options.workDir,
    enabled: true,
    cacheDir: join(tmpdir(), "newcode-eval-cache"),
  });
  const background = createBackgroundCommands();
  const diagnostics = createDiagnostics({
    workspaceRoot: options.workDir,
    sandbox,
    // The fixtures are ours, as below.
    mayRunProjectCode: () => options.runsChecks,
  });
  const services = { checkpoints, sandbox, background, diagnostics };
  try {
    return await runTurns({ ...options, ...services });
  } finally {
    background.closeAll();
    diagnostics.close();
    checkpoints.close();
    await rm(dir, { recursive: true, force: true });
  }
}

type RunAgentOptions = {
  task: EvalTask;
  workDir: string;
  modelId: CodingModelId;
  maxOutputTokens: number;
  /** False is what a user gets who answers "Never" to running the checks. */
  runsChecks: boolean;
};

async function runTurns({
  task,
  workDir,
  modelId,
  maxOutputTokens,
  runsChecks,
  checkpoints,
  sandbox,
  background,
  diagnostics,
}: RunAgentOptions & {
  checkpoints: Checkpoints;
  sandbox: Sandbox;
  background: BackgroundCommands;
  diagnostics: Diagnostics;
}): Promise<AgentRun> {
  // As the CLI sends it, minus the user's own files: results shouldn't
  // depend on whose machine runs the eval.
  const projectContext = await discoverProjectContext({
    workspaceRoot: workDir,
    homeDir: null,
  });
  const agent = createCodingAgent(task.mode, modelId, {
    maxOutputTokens,
    projectContext,
    runsChecks,
  });
  // As the user's commands run: in the sandbox where there is one.
  const checker = createTurnChecker({
    workspaceRoot: workDir,
    sandbox,
    checkpoints,
    // The fixtures are ours.
    allow: async () => (runsChecks ? "allow" : "deny"),
  });
  const model = getCodingModel(modelId);
  const signal = AbortSignal.timeout(task.timeoutMs);
  const budgetTokens = task.contextBudgetTokens ?? contextTokenBudget(model);
  const [firstTurn, ...laterTurns] = task.turns;
  const history: ModelMessage[] = [{ role: "user", content: firstTurn }];
  const run: AgentRun = {
    finalText: null,
    error: null,
    requests: [],
    toolCalls: [],
    compactions: [],
    checks: [],
    questions: [],
    editCases: [],
  };
  const reads = createFileReads();
  const guardedRunTool = createGuardedRunTool({
    workspaceRoot: workDir,
    mode: task.mode,
    sandbox,
    reads,
    repeatedCalls: createRepeatedCalls({ workspaceRoot: workDir, checkpoints }),
    background,
    diagnostics,
    checkpoints,
    permissions: createPermissions({
      workspaceRoot: workDir,
      // Not the rules of whoever runs the eval.
      rules: () => [],
      ask: async ({ questions }) => {
        run.questions.push(...questions);
        const isSecret = questions.some(
          ({ needsAnswer }) => needsAnswer === "secret",
        );
        return isSecret && !task.allowsSecretFiles
          ? { allow: "no", feedback: null }
          : { allow: "once" };
      },
      sandboxed: sandbox.isOn,
    }),
  });
  const runTool = recordEditCases(guardedRunTool, workDir, run.editCases);
  let earlierTurns: Checks[] = [];
  let thisTurn: Checks[] = [];
  checkpoints.beginTurn(firstTurn);
  let compaction: Compaction | null = null;
  let reportedTokens: number | null = null;

  for (let request = 1; request <= task.maxRequests; request += 1) {
    const contextTokens = estimateContextTokens(
      compactedHistory(history, compaction),
      reportedTokens,
    );
    if (shouldCompact({ contextTokens }, model, budgetTokens)) {
      const compacted = await compactSession({
        messages: history,
        model,
        previous: compaction,
        budgetTokens,
        abortSignal: signal,
      });
      if (compacted.ok) {
        const start: number = compaction === null ? 0 : compaction.keepFrom;
        compaction = compacted.compaction;
        run.compactions.push({
          request,
          result: {
            modelId: compacted.modelId,
            summarizedMessages: compaction.keepFrom - start,
            summary: compaction.summary,
            usage: compacted.usage,
          },
          error: null,
        });
      } else if (compacted.reason === "failed") {
        run.compactions.push({
          request,
          result: null,
          error: errorMessage(compacted.error),
        });
      }
    }

    reads.startRequest();
    const attempt = await streamWithRetry(
      agent,
      buildModelContext({ messages: history, model, compaction, budgetTokens }),
      request,
      signal,
    );
    run.requests.push(...attempt.records);
    if (!attempt.ok) {
      run.error = attempt.error;
      return run;
    }
    if (run.requests.length >= MAX_MODEL_CALLS_PER_TASK) {
      run.error = {
        kind: "request_limit",
        message: `stopped after ${run.requests.length} model calls`,
      };
      return run;
    }

    const steps = summarizeSteps(attempt.steps);
    const lastStep = attempt.steps.at(-1);
    reportedTokens = lastStep?.usage.totalTokens ?? null;
    history.push(...steps.messages);
    for (const { step, call, error } of steps.answered) {
      run.toolCalls.push(toolCallRecord(request, step, call, error));
    }
    if (steps.pending.length === 0) {
      if (!steps.lastStepCalledTools) {
        const checks = await checker.check({
          end: lastStep?.finishReason === "length" ? "cut-off" : "model",
          history: { earlierTurns, thisTurn },
          sessionCredits: null,
          signal,
        });
        if (checks !== null) {
          run.checks.push(checks);
          thisTurn.push(checks);
          const result = checksMessage(checks);
          history.push(...(result === null ? [] : [result]));
          if (checks.sentBack) {
            continue;
          }
        }
        const nextTurn = laterTurns.shift();
        if (nextTurn === undefined) {
          run.finalText = lastStep?.text ?? null;
          return run;
        }
        checkpoints.beginTurn(nextTurn);
        earlierTurns = [...earlierTurns, ...thisTurn];
        thisTurn = [];
        history.push({ role: "user", content: nextTurn });
        continue;
      }
      // Every call already has a result (the SDK answered invalid ones), so
      // the CLI would send the next request with nothing new to add.
      continue;
    }

    // One at a time, in order, as the CLI does (`chat-screen.test.ts`):
    // otherwise the eval measures a different system.
    const results: ToolResultPart[] = [];
    for (const { step, call } of steps.pending) {
      const part = await runToolCall(runTool, call);
      run.toolCalls.push(
        toolCallRecord(request, step, call, toolErrorText(part.output)),
      );
      results.push(part);
    }
    history.push({ role: "tool", content: results });
  }

  run.error = {
    kind: "request_limit",
    message: `stopped after ${task.maxRequests} model requests`,
  };
  return run;
}

async function streamWithRetry(
  agent: CodingAgent,
  prompt: ModelMessage[],
  request: number,
  signal: AbortSignal,
): Promise<Attempt> {
  const records: RequestRecord[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_REQUEST; attempt += 1) {
    const startedAt = performance.now();
    try {
      const steps = await streamSteps(agent, prompt, signal);
      records.push(
        ...steps.map((step, index) =>
          stepRecord(request, index + 1, attempt, step),
        ),
      );
      return { ok: true, steps, records };
    } catch (error) {
      if (signal.aborted) {
        return {
          ok: false,
          error: { kind: "timeout", message: "task timed out" },
          records,
        };
      }

      if (!APICallError.isInstance(error) || error.statusCode !== 429) {
        records.push(failedRecord(request, attempt, "error", startedAt, null));
        return {
          ok: false,
          error: { kind: "api_error", message: errorMessage(error) },
          records,
        };
      }

      const retryAfterSeconds = readHeaderNumber(
        error.responseHeaders,
        "retry-after",
      );
      records.push(
        failedRecord(
          request,
          attempt,
          "rate_limited",
          startedAt,
          error.responseHeaders,
          retryAfterSeconds,
        ),
      );
      if (attempt < MAX_ATTEMPTS_PER_REQUEST) {
        await Bun.sleep(retryWaitMs(retryAfterSeconds));
      }
    }
  }

  return {
    ok: false,
    error: {
      kind: "rate_limited",
      message: `429 on all ${MAX_ATTEMPTS_PER_REQUEST} attempts at request ${request}`,
    },
    records,
  };
}

/**
 * One agent request, streamed as the chat route does it: the product's
 * limits on provider silence only work on a stream. Throws the provider's
 * error, which a stream reports as a part.
 */
async function streamSteps(
  agent: CodingAgent,
  prompt: ModelMessage[],
  abortSignal: AbortSignal,
): Promise<AgentStep[]> {
  const result = await agent.stream({ prompt, abortSignal });
  for await (const part of result.stream) {
    if (part.type === "error") {
      throw part.error;
    }
    if (part.type === "abort") {
      throw new Error("The request was aborted");
    }
  }
  return result.steps;
}

async function runToolCall(
  runTool: (name: string, input: unknown) => Promise<unknown>,
  call: { toolCallId: string; toolName: string; input: unknown },
): Promise<ToolResultPart> {
  const base: Omit<ToolResultPart, "output"> = {
    type: "tool-result",
    toolCallId: call.toolCallId,
    toolName: call.toolName,
  };

  // What the CLI's history sends: the tool's own text for the model where it
  // has one, else JSON; and the error text the CLI sends as `output-error`
  // when a tool throws.
  try {
    const output = jsonValueSchema.parse(
      await runTool(call.toolName, call.input),
    );
    return { ...base, output: modelOutputOf(call.toolName, output) };
  } catch (error) {
    return {
      ...base,
      output: { type: "error-text", value: errorMessage(error) },
    };
  }
}

/**
 * Reads the steps of one `agent.generate()` call. In `ai` v7,
 * `result.response.messages` holds only the last step's messages while
 * `result.toolCalls` lists every step's calls, so the history and the pending
 * calls must be built from the steps themselves.
 */
export function summarizeSteps(steps: readonly StepView[]): StepsSummary {
  const messages = steps.flatMap((step) => step.response.messages);
  const outputs = toolOutputsById(messages);
  const lastStep = steps.at(-1);
  const summary: StepsSummary = {
    messages,
    answered: [],
    pending: [],
    lastStepCalledTools:
      lastStep !== undefined && lastStep.toolCalls.some(isDefined),
  };

  steps.forEach((view, index) => {
    const step = index + 1;
    // The mode's tool set is a `Partial` map, so the SDK types each call as
    // possibly undefined; narrow it rather than cast.
    for (const call of view.toolCalls.filter(isDefined)) {
      const output = outputs.get(call.toolCallId);
      if (output === undefined) {
        summary.pending.push({ step, call });
      } else {
        summary.answered.push({ step, call, error: toolErrorText(output) });
      }
    }
  });
  return summary;
}

function toolOutputsById(
  messages: readonly ModelMessage[],
): Map<string, ToolResultPart["output"]> {
  const outputs = new Map<string, ToolResultPart["output"]>();
  for (const message of messages) {
    if (message.role !== "tool") {
      continue;
    }
    for (const part of message.content) {
      if (part.type === "tool-result") {
        outputs.set(part.toolCallId, part.output);
      }
    }
  }
  return outputs;
}

function toolErrorText(output: ToolResultPart["output"]): string | null {
  switch (output.type) {
    case "error-text":
      return output.value;
    case "error-json":
      return JSON.stringify(output.value);
    default:
      return null;
  }
}

function toolCallRecord(
  request: number,
  step: number,
  call: StepToolCall,
  error: string | null,
): ToolCallRecord {
  return {
    request,
    step,
    name: call.toolName,
    input: JSON.stringify(call.input).slice(0, TOOL_INPUT_PREVIEW_CHARS),
    error,
  };
}

function stepRecord(
  request: number,
  step: number,
  attempt: number,
  result: AgentStep,
): RequestRecord {
  const { usage, response } = result;
  return {
    request,
    step,
    attempt,
    outcome: "ok",
    finishReason: result.finishReason,
    inputTokens: usage.inputTokens ?? null,
    uncachedInputTokens: usage.inputTokenDetails.noCacheTokens ?? null,
    cacheReadTokens: usage.inputTokenDetails.cacheReadTokens ?? null,
    cacheWriteTokens: usage.inputTokenDetails.cacheWriteTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    inputTokensRemaining: readHeaderNumber(
      response.headers,
      "anthropic-ratelimit-input-tokens-remaining",
    ),
    outputTokensRemaining: readHeaderNumber(
      response.headers,
      "anthropic-ratelimit-output-tokens-remaining",
    ),
    retryAfterSeconds: null,
    durationMs: Math.round(result.performance.stepTimeMs),
  };
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function failedRecord(
  request: number,
  attempt: number,
  outcome: "rate_limited" | "error",
  startedAt: number,
  headers: Record<string, string> | undefined | null,
  retryAfterSeconds: number | null = null,
): RequestRecord {
  return {
    request,
    step: null,
    attempt,
    outcome,
    finishReason: null,
    inputTokens: null,
    uncachedInputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    outputTokens: null,
    inputTokensRemaining: readHeaderNumber(
      headers,
      "anthropic-ratelimit-input-tokens-remaining",
    ),
    outputTokensRemaining: readHeaderNumber(
      headers,
      "anthropic-ratelimit-output-tokens-remaining",
    ),
    retryAfterSeconds,
    durationMs: elapsedMs(startedAt),
  };
}

export function readHeaderNumber(
  headers: Record<string, string> | undefined | null,
  name: string,
): number | null {
  const raw = headers?.[name];
  if (raw === undefined) {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function retryWaitMs(retryAfterSeconds: number | null): number {
  const seconds =
    retryAfterSeconds === null
      ? DEFAULT_RETRY_AFTER_SECONDS
      : Math.min(retryAfterSeconds, MAX_RETRY_WAIT_SECONDS);
  return seconds * 1_000;
}

function elapsedMs(startedAt: number): number {
  return Math.round(performance.now() - startedAt);
}
