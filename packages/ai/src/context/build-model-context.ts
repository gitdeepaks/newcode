import type { ModelMessage, ToolResultPart } from "ai";
import { isChecksMessage } from "../checks/note";
import { contextTokenBudget, estimateTokens, type ModelLimits } from "./budget";

/** What a pruned tool output says instead. */
export const PRUNED_TOOL_OUTPUT = "[output pruned]";

/** Newest tool output in the current turn that is never pruned, in tokens. */
export const PROTECTED_TOOL_OUTPUT_TOKENS = 40_000;

/**
 * A summary standing in for the start of a history. `keepFrom` is the index
 * of the first message kept verbatim; everything before it is summarized.
 */
export type Compaction = { summary: string; keepFrom: number };

/**
 * The history as it stands after `compaction`: the summary, then the kept
 * messages. When the cut falls inside a turn, that turn's user message comes
 * along, so the model still has the request it is working on word for word.
 *
 * The summary goes in as a user message, not a system one: it is distilled
 * from file contents and command output, which must not gain authority.
 */
export function compactedHistory(
  messages: readonly ModelMessage[],
  compaction: Compaction | null,
): ModelMessage[] {
  if (compaction === null) {
    return [...messages];
  }
  const { summary, keepFrom } = compaction;
  const first = messages[keepFrom];
  const request =
    first === undefined || isRequest(first)
      ? undefined
      : messages.slice(0, keepFrom).findLast(isRequest);
  return [
    {
      role: "user",
      content: `<conversation_summary>\nEarlier messages in this conversation were replaced by this summary. Where it differs from the user's own messages or from the files, trust those.\n\n${summary}\n</conversation_summary>`,
    },
    ...(request === undefined ? [] : [request]),
    ...messages.slice(keepFrom),
  ];
}

/**
 * The messages to send for one model call (C1). The history starts from the
 * latest compaction, if there is one. Under budget, it then goes unchanged.
 * Over budget (compaction failed, or one turn outgrew it), the oldest
 * content goes first:
 *
 * 1. tool outputs from earlier turns become {@link PRUNED_TOOL_OUTPUT};
 * 2. then tool outputs in the current turn, except the newest
 *    {@link PROTECTED_TOOL_OUTPUT_TOKENS};
 * 3. then whole earlier turns.
 *
 * The first user message (the original request, or the summary that replaced
 * it), the current turn's user message and any system messages are always
 * kept, and tool calls always keep their results, so the model never loses
 * the task.
 *
 * Pruning lands at half the budget, in quarter-budget steps. The pruned
 * prefix then moves only after about a quarter budget of new history, not
 * on every request, so Anthropic's prompt cache stays valid in between.
 */
export function buildModelContext({
  messages: history,
  model,
  compaction = null,
  budgetTokens = contextTokenBudget(model),
}: {
  messages: readonly ModelMessage[];
  model: ModelLimits;
  compaction?: Compaction | null;
  budgetTokens?: number;
}): ModelMessage[] {
  const messages = compactedHistory(history, compaction);
  const total = estimateTokens(messages);
  if (total <= budgetTokens) {
    return messages;
  }

  const step = Math.max(1, Math.floor(budgetTokens / 4));
  const goal = Math.ceil((total - budgetTokens / 2) / step) * step;
  const userIndexes = messages.flatMap((message, index) =>
    isRequest(message) ? [index] : [],
  );
  const firstUser = userIndexes.at(0);
  const currentTurnStart = userIndexes.at(-1);
  if (firstUser === undefined || currentTurnStart === undefined) {
    return messages;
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

/** Whether the user sent it, rather than newcode with a check's result. */
function isRequest(message: ModelMessage): boolean {
  return message.role === "user" && !isChecksMessage(message);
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
