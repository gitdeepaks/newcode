import {
  type FinishReason,
  generateText,
  type InferUITools,
  type LanguageModelUsage,
  type ModelMessage,
  stepCountIs,
  ToolLoopAgent,
  type UIMessage,
} from "ai";
import type { UndoNote } from "./checkpoints/undo-note";
import type { Checks } from "./checks/result";
import { buildModelContext } from "./context/build-model-context";
import { agentTools, type CustomAgent } from "./definitions/agent-definition";
import { getSystemInstructions } from "./instructions";
import {
  anthropicReasoning,
  createCodingLanguageModel,
  openaiReasoning,
  STREAMING_TIMEOUTS,
} from "./language-model";
import type { MessageMetadata } from "./message-metadata";
import {
  type CodingModelConfig,
  type CodingModelId,
  DEFAULT_CODING_MODEL_ID,
  getCodingModel,
} from "./models";
import { DEFAULT_MODE, type Mode, toolsFor } from "./modes";
import type { ProjectContext } from "./project-context/schema";
import { cachedSystemPrompt, withLastMessageCached } from "./prompt-cache";
import {
  createRetryingFetch,
  type RetryClock,
  systemClock,
} from "./provider-retry";
import {
  affordableReplyTokens,
  MIN_CONTINUED_REPLY_TOKENS,
} from "./reply-limit";
import {
  type ListedSubagent,
  type Subagent,
  subagentTraits,
} from "./subagents/subagent";
import { pickCodingTools, type storedCodingTools } from "./tools/registry";
import { taskTool } from "./tools/task-tool";
import { addUsage, NO_USAGE, type TokenUsage, toTokenUsage } from "./usage";

export { checksMessage } from "./checks/note";
export {
  billableContextTokens,
  estimateContextTokens,
  estimateTokens,
} from "./context/budget";
export {
  buildModelContext,
  type Compaction,
  compactedHistory,
  PRUNED_TOOL_OUTPUT,
} from "./context/build-model-context";
export {
  COMPACTION_REPLY_TOKENS,
  type CompactionResult,
  compactionModel,
  compactSession,
} from "./context/compact-session";
export { toModelHistory } from "./context/model-history";
export { RETRY_POLICY, type RetryClock } from "./provider-retry";
export { toChatError } from "./to-chat-error";

const RECOMMENDED_NEXT_PROMPT_SYSTEM =
  "You write the message that the user of a coding session is likely to send next. You are not the assistant in that session, and you don't answer it.";
const MAX_SUGGESTION_CHARS = 160;
/**
 * Comes after the session. With only instructions before it, the model often
 * went on as the assistant.
 */
const RECOMMENDED_NEXT_PROMPT_REQUEST = `The session so far is above. Write the user's next message: one request or question to the assistant, in the user's words, about the work above. At most ${MAX_SUGGESTION_CHARS} characters. Write only the message, without quotes or an explanation.`;
/** The longest suggestion, in tokens. */
export const SUGGESTION_REPLY_TOKENS = 600;
const RECOMMENDED_NEXT_PROMPT_MODEL_ID = "gpt-6-luna" satisfies CodingModelId;

/**
 * Reasoning settings from the registry (C9): Anthropic adaptive thinking at
 * the model's effort, or OpenAI's `reasoningEffort`. A model with no default
 * effort gets no options.
 */
export function getCodingProviderOptions(model: CodingModelConfig) {
  if (model.defaultReasoningEffort === null) {
    return {};
  }
  switch (model.provider) {
    case "anthropic":
      return anthropicReasoning(model.defaultReasoningEffort);
    case "openai":
      return openaiReasoning(model.defaultReasoningEffort);
  }
}

export type CodingAgentOptions = {
  /**
   * Overrides the model's `limits.maxOutputTokens`. Only the eval uses it,
   * to compare runs under a smaller cap.
   */
  maxOutputTokens?: number;
  /**
   * Keeps the request's calls within what the user has left, by limiting how
   * long each reply can get. `contextTokens` is the size of the first call.
   */
  spendLimit?: { credits: number; contextTokens: number };
  /**
   * The HTTP client under the retry policy. Tests pass a scripted fake
   * provider here, and a fake `clock` so retries don't really wait.
   */
  fetch?: typeof globalThis.fetch;
  clock?: RetryClock;
  /** The workspace's instruction files and environment, from the CLI. */
  projectContext?: ProjectContext | null;
  /** Whether the CLI runs the project's checks when the model stops. */
  runsChecks?: boolean;
  /** Whether the CLI can run subagents, so the model gets `task`. */
  runsSubagents?: boolean;
  /**
   * The subagent to be, instead of the main agent: it decides the tools, the
   * instructions and how long a reply can get. In its last request it has no
   * tools left to call, and must write its report.
   */
  subagent?: { agent: Subagent; isLastRequest: boolean } | null;
  /** Those from files that the model may start with `task`. */
  subagents?: readonly ListedSubagent[];
  /**
   * The agent from a file to be, instead of one of the modes: it decides the
   * tools and the instructions. `mode` is its Base Mode.
   */
  agent?: CustomAgent | null;
};

const LAST_REQUEST_NOTE =
  "You have reached your limit of requests, so you can't call any more tools. Write your report now from what you have, and say what is left to do.";

/**
 * The coding agent for one request. Call `stream`, not `generate`: the
 * silence limits assume a streamed reply.
 */
export function createCodingAgent(
  mode: Mode = DEFAULT_MODE,
  modelId: CodingModelId = DEFAULT_CODING_MODEL_ID,
  options: CodingAgentOptions = {},
) {
  const modelConfig = getCodingModel(modelId);
  const {
    subagent = null,
    agent = null,
    runsSubagents = false,
    subagents = [],
  } = options;
  const isLastRequest = subagent?.isLastRequest === true;
  const traits = subagent === null ? null : subagentTraits(subagent.agent);

  const instructions = getSystemInstructions({
    mode,
    model: modelConfig,
    projectContext: options.projectContext ?? null,
    runsChecks: options.runsChecks ?? false,
    runsSubagents,
    subagent: subagent === null ? null : subagent.agent,
    agent,
  });
  const mainTools =
    agent === null
      ? toolsFor(mode, modelConfig, { runsSubagents })
      : agentTools(agent.definition, modelConfig, { runsSubagents });
  const tools = pickCodingTools(
    traits === null ? mainTools : traits.toolsFor(modelConfig),
  );
  const { promptCache } = modelConfig.capabilities;
  const maxOutputTokens =
    options.maxOutputTokens ??
    (traits === null
      ? modelConfig.limits.maxOutputTokens
      : traits.maxReplyTokens);
  const { spendLimit } = options;

  /** What the next call may write, given what the ones before it used. */
  function replyTokensAfter(steps: readonly { usage: LanguageModelUsage }[]) {
    if (spendLimit === undefined) {
      return maxOutputTokens;
    }
    const calls = steps.map(({ usage }) => toTokenUsage(usage, modelConfig));
    const last = calls.at(-1);
    return Math.min(
      maxOutputTokens,
      affordableReplyTokens({
        model: modelConfig,
        credits: spendLimit.credits,
        spentUsd: calls.reduce(addUsage, NO_USAGE).costUsd,
        contextTokens:
          last === undefined
            ? spendLimit.contextTokens
            : last.inputTokens + last.outputTokens,
      }),
    );
  }

  return new ToolLoopAgent({
    model: createCodingLanguageModel(
      modelConfig.id,
      createRetryingFetch(options.fetch ?? globalThis.fetch, {
        timeouts: STREAMING_TIMEOUTS[modelConfig.provider],
        clock: options.clock ?? systemClock,
      }),
    ),
    // Each model's own output limit (C2). Anthropic's per-minute limits
    // don't count max_tokens (OTPM counts tokens actually generated) and the
    // default ITPM counts only uncached input, so a low cap guards against
    // nothing; it only truncated long files and plans. Thinking tokens count
    // inside max_tokens, which is why thinking waits for this limit.
    maxOutputTokens,
    // The SDK's retries stay off: a 429's retry-after is often about 100 s
    // and its default 2 retries would block the turn for minutes. The
    // retrying fetch above applies our own, bounded policy (C3).
    maxRetries: 0,
    // Anthropic caches only up to explicit breakpoints: the system prompt
    // (with the tools before it) and the last message of each step.
    instructions: promptCache ? cachedSystemPrompt(instructions) : instructions,
    prepareStep: ({ messages: history, steps }) => {
      const messages: ModelMessage[] = isLastRequest
        ? [...history, { role: "user", content: LAST_REQUEST_NOTE }]
        : history;
      return {
        messages: promptCache ? withLastMessageCached(messages) : messages,
        ...(spendLimit === undefined
          ? {}
          : {
              maxOutputTokens: Math.max(
                MIN_CONTINUED_REPLY_TOKENS,
                replyTokensAfter(steps),
              ),
            }),
      };
    },
    // Still declared for the last request: the history has calls of them.
    tools:
      tools.task === undefined
        ? tools
        : { ...tools, task: taskTool(subagents) },
    ...(isLastRequest ? { toolChoice: "none" } : {}),
    // The loop goes on by itself only after a tool call with invalid input.
    // One cut off by the output limit is that too, with OpenAI: trying again
    // would pay for the same long reply up to ten times.
    stopWhen: [
      stepCountIs(10),
      ({ steps }) => steps.at(-1)?.finishReason === "length",
      ({ steps }) =>
        spendLimit !== undefined &&
        replyTokensAfter(steps) < MIN_CONTINUED_REPLY_TOKENS,
    ],
    providerOptions: getCodingProviderOptions(modelConfig),
  });
}

/** The cheap model that writes next-prompt suggestions. */
export const suggestionModel = getCodingModel(RECOMMENDED_NEXT_PROMPT_MODEL_ID);

export async function generateRecommendedNextPrompt({
  messages,
  abortSignal,
  fetch,
}: {
  messages: ModelMessage[];
  abortSignal: AbortSignal;
  fetch?: typeof globalThis.fetch;
}): Promise<{ prompt: string; usage: TokenUsage }> {
  const result = await generateText({
    model: createCodingLanguageModel(RECOMMENDED_NEXT_PROMPT_MODEL_ID, fetch),
    system: RECOMMENDED_NEXT_PROMPT_SYSTEM,
    messages: [
      ...buildModelContext({ messages, model: suggestionModel }),
      { role: "user", content: RECOMMENDED_NEXT_PROMPT_REQUEST },
    ],
    maxOutputTokens: SUGGESTION_REPLY_TOKENS,
    maxRetries: 0,
    abortSignal,
    // Hidden reasoning counts against the 600 tokens and has cut suggestions
    // short before. A one-line suggestion needs none.
    providerOptions: openaiReasoning("none"),
  });

  const prompt = toRecommendedNextPrompt(result);
  return {
    prompt: lastReplyText(messages).includes(prompt) ? "" : prompt,
    usage: toTokenUsage(result.usage, suggestionModel),
  };
}

const SESSION_TITLE_SYSTEM =
  "Name this coding session from the user's first request and the start of the reply to it. Return only the name: at most 6 words, sentence case, no quotes and no full stop.";
/** The longest title, in tokens, with room to spare. */
export const TITLE_REPLY_TOKENS = 60;
/** What of the prompt and the reply a title is written from. */
const TITLE_SOURCE_CHARS = 2_000;

/**
 * A session's title, by the cheap model that writes suggestions. Empty if
 * the model gave none that fits.
 */
export async function generateSessionTitle({
  prompt,
  reply,
  abortSignal,
}: {
  prompt: string;
  reply: string;
  abortSignal: AbortSignal;
}): Promise<{ title: string; usage: TokenUsage }> {
  const result = await generateText({
    model: createCodingLanguageModel(RECOMMENDED_NEXT_PROMPT_MODEL_ID),
    system: SESSION_TITLE_SYSTEM,
    prompt: `<request>\n${prompt.slice(0, TITLE_SOURCE_CHARS)}\n</request>\n<reply>\n${reply.slice(0, TITLE_SOURCE_CHARS)}\n</reply>`,
    maxOutputTokens: TITLE_REPLY_TOKENS,
    maxRetries: 0,
    abortSignal,
    providerOptions: openaiReasoning("none"),
  });

  return {
    title: toSessionTitle(result),
    usage: toTokenUsage(result.usage, suggestionModel),
  };
}

/** The title to keep of what the model wrote: one short line, or none. */
export function toSessionTitle({
  text,
  finishReason,
}: {
  text: string;
  finishReason: FinishReason;
}): string {
  const title = text
    .trim()
    .split("\n")[0]
    ?.replace(/^["'`]+|["'`.]+$/g, "")
    .trim();
  return finishReason === "stop" && title !== undefined && title.length <= 80
    ? title
    : "";
}

function lastReplyText(messages: readonly ModelMessage[]): string {
  const content = messages.findLast(
    ({ role }) => role === "assistant",
  )?.content;
  if (content === undefined || typeof content === "string") {
    return content ?? "";
  }
  return content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
}

/** Talk about the task of suggesting, or an answer from the assistant. */
const NOT_FROM_THE_USER =
  /\bnext (user )?(prompt|message)\b|^suggest(ion|ed)?\b.{0,20}:|^I(['’](ve|ll)| can(['’]t|not)?)\b/i;

/**
 * The placeholder text to show for a generated suggestion, or none: a wrong
 * one is worse. One cut off by the token limit is half a sentence. Without
 * reasoning, the model sometimes thinks in its answer, which is then long or
 * talks about the prompt it was asked for.
 */
export function toRecommendedNextPrompt({
  text,
  finishReason,
}: {
  text: string;
  finishReason: FinishReason;
}) {
  const suggestion = text.trim();
  return finishReason !== "stop" ||
    suggestion.length > MAX_SUGGESTION_CHARS ||
    suggestion.includes("\n") ||
    NOT_FROM_THE_USER.test(suggestion)
    ? ""
    : suggestion;
}

// Message history spans modes, so the UI message type needs the full coding
// tool universe rather than a per-mode subset.
export type CodingAgentUIMessage = UIMessage<
  MessageMetadata | undefined,
  { undo: UndoNote; checks: Checks },
  InferUITools<typeof storedCodingTools>
>;
