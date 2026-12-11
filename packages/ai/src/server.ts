import {
  type AnthropicLanguageModelOptions,
  createAnthropic,
} from "@ai-sdk/anthropic";
import {
  createOpenAI,
  type OpenAILanguageModelResponsesOptions,
} from "@ai-sdk/openai";
import {
  type FinishReason,
  generateText,
  type InferUITools,
  type LanguageModel,
  type ModelMessage,
  stepCountIs,
  ToolLoopAgent,
  type UIMessage,
} from "ai";
import { buildModelContext } from "./context/build-model-context";
import { getSystemInstructions } from "./instructions";
import {
  type CodingModelConfig,
  type CodingModelId,
  DEFAULT_CODING_MODEL_ID,
  getCodingModel,
} from "./models";
import { DEFAULT_MODE, type Mode } from "./modes";
import type { ProjectContext } from "./project-context/schema";
import { cachedSystemPrompt, withLastMessageCached } from "./prompt-cache";
import {
  createRetryingFetch,
  type RetryClock,
  systemClock,
} from "./provider-retry";
import { type allCodingTools, getCodingToolsForMode } from "./tools/registry";

export {
  buildModelContext,
  contextTokenBudget,
  estimateTokens,
  PRUNED_TOOL_OUTPUT,
} from "./context/build-model-context";
export { RETRY_POLICY, type RetryClock } from "./provider-retry";
export { toChatError } from "./to-chat-error";

/**
 * The provider model for a registry entry, under its real API id (C4).
 * `fetch` is the HTTP client the provider calls.
 */
function createCodingLanguageModel(
  modelId: CodingModelId,
  fetch: typeof globalThis.fetch = globalThis.fetch,
): LanguageModel {
  const model = getCodingModel(modelId);

  switch (model.provider) {
    case "anthropic":
      return createAnthropic({ fetch })(model.apiModelId);
    case "openai":
      return createOpenAI({ fetch })(model.apiModelId);
  }
}

const RECOMMENDED_NEXT_PROMPT_SYSTEM =
  "Given this coding conversation, suggest exactly one useful next user prompt. Return only the prompt text. Keep it under 160 characters.";
const RECOMMENDED_NEXT_PROMPT_MODEL_ID = "gpt-5-nano" satisfies CodingModelId;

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
      return {
        anthropic: {
          thinking: { type: "adaptive" },
          effort: model.defaultReasoningEffort,
        } satisfies AnthropicLanguageModelOptions,
      };
    case "openai":
      return {
        openai: {
          reasoningEffort: model.defaultReasoningEffort,
        } satisfies OpenAILanguageModelResponsesOptions,
      };
  }
}

export type CodingAgentOptions = {
  /**
   * Overrides the model's `limits.maxOutputTokens`. Only the eval uses it,
   * to compare runs under a smaller cap.
   */
  maxOutputTokens?: number;
  /**
   * The HTTP client under the retry policy. Tests pass a scripted fake
   * provider here, and a fake `clock` so retries don't really wait.
   */
  fetch?: typeof globalThis.fetch;
  clock?: RetryClock;
  /** The workspace's instruction files and environment, from the CLI. */
  projectContext?: ProjectContext | null;
};

export function createCodingAgent(
  mode: Mode = DEFAULT_MODE,
  modelId: CodingModelId = DEFAULT_CODING_MODEL_ID,
  options: CodingAgentOptions = {},
) {
  const modelConfig = getCodingModel(modelId);

  const instructions = getSystemInstructions({
    mode,
    model: modelConfig,
    projectContext: options.projectContext ?? null,
  });
  const { promptCache } = modelConfig.capabilities;

  return new ToolLoopAgent({
    model: createCodingLanguageModel(
      modelConfig.id,
      createRetryingFetch(
        options.fetch ?? globalThis.fetch,
        options.clock ?? systemClock,
      ),
    ),
    // Each model's own output limit (C2). Anthropic's per-minute limits
    // don't count max_tokens (OTPM counts tokens actually generated) and the
    // default ITPM counts only uncached input, so a low cap guards against
    // nothing; it only truncated long files and plans. Thinking tokens count
    // inside max_tokens, which is why thinking waits for this limit.
    maxOutputTokens:
      options.maxOutputTokens ?? modelConfig.limits.maxOutputTokens,
    // The SDK's retries stay off: a 429's retry-after is often about 100 s
    // and its default 2 retries would block the turn for minutes. The
    // retrying fetch above applies our own, bounded policy (C3).
    maxRetries: 0,
    // Anthropic caches only up to explicit breakpoints: the system prompt
    // (with the tools before it) and the last message of each step.
    instructions: promptCache ? cachedSystemPrompt(instructions) : instructions,
    prepareStep: ({ messages }) =>
      promptCache ? { messages: withLastMessageCached(messages) } : {},
    tools: getCodingToolsForMode(mode),
    stopWhen: stepCountIs(10),
    providerOptions: getCodingProviderOptions(modelConfig),
  });
}

export async function generateRecommendedNextPrompt({
  messages,
  abortSignal,
}: {
  messages: ModelMessage[];
  abortSignal: AbortSignal;
}) {
  const result = await generateText({
    model: createCodingLanguageModel(RECOMMENDED_NEXT_PROMPT_MODEL_ID),
    system: RECOMMENDED_NEXT_PROMPT_SYSTEM,
    messages: buildModelContext({
      messages,
      model: getCodingModel(RECOMMENDED_NEXT_PROMPT_MODEL_ID),
    }),
    maxOutputTokens: 600,
    maxRetries: 0,
    abortSignal,
    // GPT-5 Nano reasons before it answers. At its default effort that hidden
    // reasoning used 384-576 of the 600 output tokens, so suggestions came
    // back truncated or empty. A one-line suggestion needs minimal reasoning.
    providerOptions: { openai: { reasoningEffort: "minimal" } },
  });

  return toRecommendedNextPrompt(result);
}

/**
 * The placeholder text to show for a generated suggestion. A suggestion cut
 * off by the token limit is half a sentence, so it is dropped rather than shown.
 */
export function toRecommendedNextPrompt({
  text,
  finishReason,
}: {
  text: string;
  finishReason: FinishReason;
}) {
  return finishReason === "stop" ? text.trim() : "";
}

// Message history spans modes, so the UI message type needs the full coding
// tool universe rather than a per-mode subset.
export type CodingAgentUIMessage = UIMessage<
  unknown,
  never,
  InferUITools<typeof allCodingTools>
>;
