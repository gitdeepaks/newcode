import type { ModelMessage, ToolResultPart } from "ai";
import type { CustomAgent } from "../definitions/agent-definition";
import type { CodingModelConfig } from "../models";
import type { ProjectContext } from "../project-context/schema";
import type { ListedSubagent } from "../subagents/subagent";

/**
 * The most history one model call carries, in tokens. Every tool round-trip
 * resends the history, so on a 1M-token model this, not the window, is what
 * keeps a long session affordable.
 */
export const MAX_CONTEXT_TOKEN_BUDGET = 120_000;

/**
 * Share of a hard limit that the budget may fill: the window left after the
 * output reservation, or the input size where a model's price goes up. Token
 * counts are partly estimates, so leave room for them to run high.
 */
const LIMIT_SHARE = 0.8;

const CHARS_PER_TOKEN = 4;

/** What decides how much history a model may be sent. */
export type ModelLimits = Pick<CodingModelConfig, "limits" | "pricing">;

/** The history budget for one model call to `model`, in tokens. */
export function contextTokenBudget(model: ModelLimits): number {
  const { contextTokens, maxOutputTokens } = model.limits;
  const { longPrompt } = model.pricing;
  const limit = Math.min(
    contextTokens - maxOutputTokens,
    longPrompt === undefined ? Infinity : longPrompt.aboveInputTokens,
  );
  return Math.min(MAX_CONTEXT_TOKEN_BUDGET, Math.floor(limit * LIMIT_SHARE));
}

/** Whether a conversation has outgrown the model's budget. */
export function shouldCompact(
  { contextTokens }: { contextTokens: number },
  model: ModelLimits,
  budgetTokens = contextTokenBudget(model),
): boolean {
  return contextTokens >= budgetTokens;
}

/** A rough token count: serialized characters divided by four. */
export function estimateTokens(
  value: ModelMessage | readonly ModelMessage[] | ToolResultPart["output"],
): number {
  return Math.ceil(JSON.stringify(value).length / CHARS_PER_TOKEN);
}

/**
 * Tokens the next model call will carry. `reportedTokens` is the provider's
 * count as of the last reply, so only what came after that reply (tool
 * results, a new prompt) is estimated. With no usable count, everything is.
 */
export function estimateContextTokens(
  messages: readonly ModelMessage[],
  reportedTokens: number | null,
): number {
  if (reportedTokens === null) {
    return estimateTokens(messages);
  }
  const lastReply = messages.findLastIndex(
    (message) => message.role === "assistant",
  );
  const newMessages = messages.slice(lastReply + 1);
  return newMessages.length === 0
    ? reportedTokens
    : reportedTokens + estimateTokens(newMessages);
}

/**
 * How far an estimate can fall short. Claude's tokenizer makes a token of as
 * few as 2.4 characters (measured on this repository's instructions).
 */
const ESTIMATE_SHORTFALL = 1.7;

/**
 * The system prompt without project context, and the tools: 6,915 by
 * Anthropic's token counter for Haiku in build mode, with `task`
 * (2026-12-25). Count again after adding a tool.
 */
const BASE_PROMPT_TOKENS = 7_000;

/**
 * The most tokens a call is likely to be billed for, to set money aside for
 * it. Unlike {@link estimateContextTokens} it leans high: text no provider
 * has counted yet is rounded up, and a first call includes the system prompt.
 */
export function billableContextTokens(
  {
    contextTokens,
    reportedTokens,
    projectContext = null,
    agent = null,
    subagents = [],
  }: {
    /** From {@link estimateContextTokens}. */
    contextTokens: number;
    reportedTokens: number | null;
    projectContext?: ProjectContext | null;
    /** From a file: its text comes on top of {@link BASE_PROMPT_TOKENS}. */
    agent?: CustomAgent | null;
    /** Those from files that `task` lists. */
    subagents?: readonly ListedSubagent[];
  },
  model: ModelLimits,
): number {
  const sentTokens = Math.min(contextTokens, contextTokenBudget(model));
  // Also when there is a count: that can be of a call without these agents.
  const agentTokens =
    [...(agent === null ? [] : [agent.definition]), ...subagents].reduce(
      (chars, each) => chars + JSON.stringify(each).length,
      0,
    ) *
    (ESTIMATE_SHORTFALL / CHARS_PER_TOKEN);
  if (reportedTokens !== null) {
    const newTokens = Math.max(0, sentTokens - reportedTokens);
    return Math.ceil(
      sentTokens + newTokens * (ESTIMATE_SHORTFALL - 1) + agentTokens,
    );
  }
  const projectTokens =
    projectContext === null
      ? 0
      : JSON.stringify(projectContext).length / CHARS_PER_TOKEN;
  return (
    BASE_PROMPT_TOKENS +
    Math.ceil((sentTokens + projectTokens) * ESTIMATE_SHORTFALL + agentTokens)
  );
}
