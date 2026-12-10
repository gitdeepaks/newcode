import {
  APICallError,
  type FinishReason,
  type ModelMessage,
  type ToolResultPart,
} from "ai";
import type { CodingModelId } from "newcode-ai";
import { createRunTool, type RunTool } from "newcode-ai/client";
import { createCodingAgent, pruneAgentContext } from "newcode-ai/server";
import { z } from "zod";
import { errorMessage } from "./result";
import type { EvalTask } from "./task";

export type TaskRunError = {
  kind: "rate_limited" | "request_limit" | "timeout" | "api_error";
  message: string;
};

/** One HTTP attempt at a model request. */
export type RequestRecord = {
  /** 1-based model request (tool round-trip) within the task. */
  request: number;
  /** 1-based attempt; above 1 only after a 429. */
  attempt: number;
  outcome: "ok" | "rate_limited" | "error";
  finishReason: FinishReason | null;
  inputTokens: number | null;
  uncachedInputTokens: number | null;
  cacheReadTokens: number | null;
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
  name: string;
  /** The call's input as JSON, cut to {@link TOOL_INPUT_PREVIEW_CHARS}. */
  input: string;
  /** The error text sent back to the model; null on success. */
  error: string | null;
};

export type AgentRun = {
  /** The agent's last reply; null when the run ended in an error. */
  finalText: string | null;
  error: TaskRunError | null;
  requests: RequestRecord[];
  toolCalls: ToolCallRecord[];
};

type CodingAgent = ReturnType<typeof createCodingAgent>;
type AgentResult = Awaited<ReturnType<CodingAgent["generate"]>>;
type Attempt =
  | { ok: true; result: AgentResult; records: RequestRecord[] }
  | { ok: false; error: TaskRunError; records: RequestRecord[] };

// The product fails a turn on the first 429 (`maxRetries: 0`). The eval waits
// and retries instead, so a task can finish and every 429 gets counted.
const MAX_ATTEMPTS_PER_REQUEST = 4;
const DEFAULT_RETRY_AFTER_SECONDS = 30;
const MAX_RETRY_WAIT_SECONDS = 120;

const TOOL_INPUT_PREVIEW_CHARS = 200;

const jsonValueSchema = z.json();

/**
 * Runs the coding agent on a task the way the CLI does: each model request
 * ends at its tool calls, the tools run locally in the work dir, and the next
 * request carries their results. Every request goes through the same context
 * step as the chat route, so the eval sees what users see.
 */
export async function runAgent({
  task,
  workDir,
  modelId,
  maxOutputTokens,
}: {
  task: EvalTask;
  workDir: string;
  modelId: CodingModelId;
  maxOutputTokens: number;
}): Promise<AgentRun> {
  const agent = createCodingAgent(task.mode, modelId, { maxOutputTokens });
  const runTool = createRunTool({ workspaceRoot: workDir, mode: task.mode });
  const signal = AbortSignal.timeout(task.timeoutMs);
  const history: ModelMessage[] = [{ role: "user", content: task.prompt }];
  const run: AgentRun = {
    finalText: null,
    error: null,
    requests: [],
    toolCalls: [],
  };

  for (let request = 1; request <= task.maxRequests; request += 1) {
    const attempt = await generateWithRetry(
      agent,
      pruneAgentContext(history),
      request,
      signal,
    );
    run.requests.push(...attempt.records);
    if (!attempt.ok) {
      run.error = attempt.error;
      return run;
    }

    const { result } = attempt;
    history.push(...result.response.messages);

    const answered = toolCallIdsWithResults(result.response.messages);
    // The mode's tool set is a `Partial` map, so the SDK types each call as
    // possibly undefined; narrow it rather than cast.
    const pending = result.toolCalls
      .filter(isDefined)
      .filter((call) => !answered.has(call.toolCallId));
    if (pending.length === 0) {
      run.finalText = result.text;
      return run;
    }

    const results = await Promise.all(
      pending.map(async (call) => ({
        call,
        part: await runToolCall(runTool, call),
      })),
    );
    for (const { call, part } of results) {
      run.toolCalls.push({
        request,
        name: call.toolName,
        input: JSON.stringify(call.input).slice(0, TOOL_INPUT_PREVIEW_CHARS),
        error: part.output.type === "error-text" ? part.output.value : null,
      });
    }
    history.push({ role: "tool", content: results.map(({ part }) => part) });
  }

  run.error = {
    kind: "request_limit",
    message: `stopped after ${task.maxRequests} model requests`,
  };
  return run;
}

async function generateWithRetry(
  agent: CodingAgent,
  prompt: ModelMessage[],
  request: number,
  signal: AbortSignal,
): Promise<Attempt> {
  const records: RequestRecord[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_REQUEST; attempt += 1) {
    const startedAt = performance.now();
    try {
      const result = await agent.generate({ prompt, abortSignal: signal });
      const usage = result.totalUsage;
      const headers = result.response.headers;
      records.push({
        request,
        attempt,
        outcome: "ok",
        finishReason: result.finishReason,
        inputTokens: usage.inputTokens ?? null,
        uncachedInputTokens: usage.inputTokenDetails.noCacheTokens ?? null,
        cacheReadTokens: usage.inputTokenDetails.cacheReadTokens ?? null,
        outputTokens: usage.outputTokens ?? null,
        inputTokensRemaining: readHeaderNumber(
          headers,
          "anthropic-ratelimit-input-tokens-remaining",
        ),
        outputTokensRemaining: readHeaderNumber(
          headers,
          "anthropic-ratelimit-output-tokens-remaining",
        ),
        retryAfterSeconds: null,
        durationMs: elapsedMs(startedAt),
      });
      return { ok: true, result, records };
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

async function runToolCall(
  runTool: RunTool,
  call: { toolCallId: string; toolName: string; input: unknown },
): Promise<ToolResultPart> {
  const base: Omit<ToolResultPart, "output"> = {
    type: "tool-result",
    toolCallId: call.toolCallId,
    toolName: call.toolName,
  };

  // Same shapes the CLI produces: a JSON output on success, and the error
  // text the CLI sends as `output-error` when a tool throws.
  try {
    const output = jsonValueSchema.parse(
      await runTool(call.toolName, call.input),
    );
    return { ...base, output: { type: "json", value: output } };
  } catch (error) {
    return {
      ...base,
      output: { type: "error-text", value: errorMessage(error) },
    };
  }
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function toolCallIdsWithResults(messages: ModelMessage[]): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.role !== "tool") {
      continue;
    }
    for (const part of message.content) {
      if (part.type === "tool-result") {
        ids.add(part.toolCallId);
      }
    }
  }
  return ids;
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
    attempt,
    outcome,
    finishReason: null,
    inputTokens: null,
    uncachedInputTokens: null,
    cacheReadTokens: null,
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
