import type { ModelMessage, ToolResultPart } from "ai";
import type { CodingModelConfig } from "../models";

/** What a pruned tool output says instead. */
export const PRUNED_TOOL_OUTPUT = "[output pruned]";

/**
 * The most history one model call carries, in estimated tokens. Every tool
 * round-trip resends the history, so this keeps a long session affordable
 * until compaction lands (Day 4).
 */
export const MAX_CONTEXT_TOKEN_BUDGET = 120_000;

/**
 * Share of the window left after the output reservation that the budget may
 * fill. Token counts are estimates, so leave room for them to run high.
 */
const CONTEXT_WINDOW_SHARE = 0.8;

/** Newest tool output in the current turn that is never pruned, in tokens. */
export const PROTECTED_TOOL_OUTPUT_TOKENS = 40_000;

const CHARS_PER_TOKEN = 4;

type ModelLimits = Pick<CodingModelConfig, "limits">;

/** The history budget for one model call to `model`, in estimated tokens. */
export function contextTokenBudget(model: ModelLimits): number {
  const { contextTokens, maxOutputTokens } = model.limits;
  return Math.min(
    MAX_CONTEXT_TOKEN_BUDGET,
    Math.floor((contextTokens - maxOutputTokens) * CONTEXT_WINDOW_SHARE),
  );
}

/** A rough token count: serialized characters divided by four. */
export function estimateTokens(
  value: ModelMessage | readonly ModelMessage[] | ToolResultPart["output"],
): number {
  return Math.ceil(JSON.stringify(value).length / CHARS_PER_TOKEN);
}

/**
 * The messages to send for one model call (C1). Under budget, the history
 * goes unchanged. Over budget, the oldest content goes first:
 *
 * 1. tool outputs from earlier turns become {@link PRUNED_TOOL_OUTPUT};
 * 2. then tool outputs in the current turn, except the newest
 *    {@link PROTECTED_TOOL_OUTPUT_TOKENS};
 * 3. then whole earlier turns.
 *
 * The first user message (the original request), the current turn's user
 * message and any system messages are always kept, and tool calls always
 * keep their results, so the model never loses the task.
 *
 * Pruning lands at half the budget, in quarter-budget steps. The pruned
 * prefix then moves only after about a quarter budget of new history, not
 * on every request, so Anthropic's prompt cache stays valid in between.
 */
export function buildModelContext({
  messages,
  model,
  budgetTokens = contextTokenBudget(model),
}: {
  messages: readonly ModelMessage[];
  model: ModelLimits;
  budgetTokens?: number;
}): ModelMessage[] {
  const total = estimateTokens(messages);
  if (total <= budgetTokens) {
    return [...messages];
  }

  const step = Math.max(1, Math.floor(budgetTokens / 4));
  const goal = Math.ceil((total - budgetTokens / 2) / step) * step;
  const userIndexes = messages.flatMap((message, index) =>
    message.role === "user" ? [index] : [],
  );
  const firstUser = userIndexes.at(0);
  const currentTurnStart = userIndexes.at(-1);
  if (firstUser === undefined || currentTurnStart === undefined) {
    return [...messages];
  }

  const pruner = new ContextPruner(messages, goal);
  const outputs = toolOutputs(messages);
  pruner.pruneOutputs(
    outputs.filter((output) => output.messageIndex < currentTurnStart),
  );
  pruner.pruneOutputs(
    unprotected(
      outputs.filter((output) => output.messageIndex > currentTurnStart),
    ),
  );
  pruner.dropTurns(earlierTurns(userIndexes, firstUser, currentTurnStart));
  return pruner.result();
}

type ToolOutputLocation = {
  messageIndex: number;
  partIndex: number;
  tokens: number;
};

const PRUNED_OUTPUT: ToolResultPart["output"] = {
  type: "text",
  value: PRUNED_TOOL_OUTPUT,
};

class ContextPruner {
  private readonly messages: ModelMessage[];
  private readonly dropped = new Set<number>();
  private remaining: number;

  constructor(messages: readonly ModelMessage[], goal: number) {
    this.messages = [...messages];
    this.remaining = goal;
  }

  /** Replaces outputs, in the given order, until the goal is met. */
  pruneOutputs(outputs: readonly ToolOutputLocation[]) {
    for (const output of outputs) {
      if (this.remaining <= 0) {
        return;
      }
      const saved = output.tokens - estimateTokens(PRUNED_OUTPUT);
      if (saved > 0) {
        this.replaceOutput(output);
        this.remaining -= saved;
      }
    }
  }

  /** Drops message ranges, in the given order, until the goal is met. */
  dropTurns(turns: ReadonlyArray<{ start: number; end: number }>) {
    for (const { start, end } of turns) {
      if (this.remaining <= 0) {
        return;
      }
      for (let index = start; index < end; index += 1) {
        const message = this.messages[index];
        if (message !== undefined) {
          this.remaining -= estimateTokens(message);
          this.dropped.add(index);
        }
      }
    }
  }

  result(): ModelMessage[] {
    return this.messages.filter((_, index) => !this.dropped.has(index));
  }

  private replaceOutput({ messageIndex, partIndex }: ToolOutputLocation) {
    const message = this.messages[messageIndex];
    if (message === undefined || message.role !== "tool") {
      return;
    }
    this.messages[messageIndex] = {
      ...message,
      content: message.content.map((part, index) =>
        index === partIndex && part.type === "tool-result"
          ? { ...part, output: PRUNED_OUTPUT }
          : part,
      ),
    };
  }
}

function toolOutputs(messages: readonly ModelMessage[]): ToolOutputLocation[] {
  return messages.flatMap((message, messageIndex) =>
    message.role === "tool"
      ? message.content.flatMap((part, partIndex) =>
          part.type === "tool-result"
            ? [{ messageIndex, partIndex, tokens: estimateTokens(part.output) }]
            : [],
        )
      : [],
  );
}

/** All but the newest {@link PROTECTED_TOOL_OUTPUT_TOKENS} of outputs. */
function unprotected(
  outputs: readonly ToolOutputLocation[],
): ToolOutputLocation[] {
  let protectedTokens = 0;
  let firstProtected = outputs.length;
  for (let index = outputs.length - 1; index >= 0; index -= 1) {
    const output = outputs[index];
    if (output === undefined) {
      continue;
    }
    if (
      firstProtected < outputs.length &&
      protectedTokens + output.tokens > PROTECTED_TOOL_OUTPUT_TOKENS
    ) {
      break;
    }
    // The newest output is always protected, however large.
    protectedTokens += output.tokens;
    firstProtected = index;
  }
  return outputs.slice(0, firstProtected);
}

/**
 * Message ranges of earlier turns, oldest first. The first turn keeps its
 * user message (the original request); later turns go whole.
 */
function earlierTurns(
  userIndexes: readonly number[],
  firstUser: number,
  currentTurnStart: number,
): Array<{ start: number; end: number }> {
  const starts = userIndexes.filter((index) => index < currentTurnStart);
  return starts.map((start, position) => ({
    start: start === firstUser ? start + 1 : start,
    end: starts[position + 1] ?? currentTurnStart,
  }));
}
