import {
  type AnthropicLanguageModelOptions,
  anthropic,
} from "@ai-sdk/anthropic";
import {
  type OpenAILanguageModelResponsesOptions,
  openai,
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
import { type allCodingTools, getCodingToolsForMode } from "./tools/registry";

export {
  buildModelContext,
  contextTokenBudget,
  estimateTokens,
  PRUNED_TOOL_OUTPUT,
} from "./context/build-model-context";

/** The provider model for a registry entry, under its real API id (C4). */
function createCodingLanguageModel(modelId: CodingModelId): LanguageModel {
  const model = getCodingModel(modelId);

  switch (model.provider) {
    case "anthropic":
      return anthropic(model.apiModelId);
    case "openai":
      return openai(model.apiModelId);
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
};

export function createCodingAgent(
  mode: Mode = DEFAULT_MODE,
  modelId: CodingModelId = DEFAULT_CODING_MODEL_ID,
  options: CodingAgentOptions = {},
) {
  const modelConfig = getCodingModel(modelId);

  return new ToolLoopAgent({
    model: createCodingLanguageModel(modelConfig.id),
    // Each model's own output limit (C2). Anthropic's per-minute limits
    // don't count max_tokens (OTPM counts tokens actually generated) and the
    // default ITPM counts only uncached input, so a low cap guards against
    // nothing; it only truncated long files and plans. Thinking tokens count
    // inside max_tokens, which is why thinking waits for this limit.
    maxOutputTokens:
      options.maxOutputTokens ?? modelConfig.limits.maxOutputTokens,
    // 429s come back with retry-after headers around 100s. Default
    // maxRetries (2) blocks the request for 3+ minutes for an error the
    // user can fix in seconds — fail fast instead.
    maxRetries: 0,
    instructions: getSystemInstructions(mode),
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
