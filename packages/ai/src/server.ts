import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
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
import { getSystemInstructions } from "./instructions";
import {
  type CodingModelConfig,
  type CodingModelId,
  DEFAULT_CODING_MODEL_ID,
  getCodingModel,
} from "./models";
import { DEFAULT_MODE, type Mode } from "./modes";
import { type allCodingTools, getCodingToolsForMode } from "./tools/registry";

export { AGENT_CONTEXT_MAX_MODEL_MESSAGES, pruneAgentContext } from "./context";

function createCodingLanguageModel(modelId: CodingModelId): LanguageModel {
  const model = getCodingModel(modelId);

  switch (model.provider) {
    case "anthropic":
      return anthropic(model.id);
    case "openai":
      return openai(getOpenAIModelId(model.id));
  }
}

function getOpenAIModelId(modelId: CodingModelId) {
  switch (modelId) {
    case "gpt-5.5":
    case "gpt-5.5-pro":
    case "gpt-5.4":
    case "gpt-5.4-pro":
      return "gpt-5.1";
    case "gpt-5.1":
    case "gpt-5-nano":
      return modelId;
    case "claude-sonnet-4-6":
    case "claude-haiku-4-5":
      return modelId;
  }
}

const RECOMMENDED_NEXT_PROMPT_SYSTEM =
  "Given this coding conversation, suggest exactly one useful next user prompt. Return only the prompt text. Keep it under 160 characters.";
const RECOMMENDED_NEXT_PROMPT_MODEL_ID = "gpt-5-nano" satisfies CodingModelId;

type CodingProviderOptions = Record<
  string,
  Record<string, boolean | string | Record<string, string>>
>;

function getCodingProviderOptions(
  model: CodingModelConfig,
): CodingProviderOptions {
  switch (model.id) {
    case "claude-sonnet-4-6":
      return {
        anthropic: {
          thinking: { type: "disabled" },
        },
      };
    case "claude-haiku-4-5":
    case "gpt-5.5":
    case "gpt-5.5-pro":
    case "gpt-5.4":
    case "gpt-5.4-pro":
    case "gpt-5.1":
    case "gpt-5-nano":
      // No provider-specific options; an empty map is equivalent to omitting them.
      return {};
  }
}

// Anthropic counts max_tokens as a reservation against the per-minute
// input-token rate limit, so leaving it at the model default (128k)
// guarantees a 429 on small accounts. Keep this low so multi-step tool
// loops still fit inside a 30k ITPM budget on small Anthropic accounts.
export const DEFAULT_MAX_OUTPUT_TOKENS = 1024;

export type CodingAgentOptions = {
  /** Overrides {@link DEFAULT_MAX_OUTPUT_TOKENS}. The eval's 429 check uses it. */
  maxOutputTokens?: number;
};

export function createCodingAgent(
  mode: Mode = DEFAULT_MODE,
  modelId: CodingModelId = DEFAULT_CODING_MODEL_ID,
  { maxOutputTokens = DEFAULT_MAX_OUTPUT_TOKENS }: CodingAgentOptions = {},
) {
  const modelConfig = getCodingModel(modelId);

  return new ToolLoopAgent({
    model: createCodingLanguageModel(modelConfig.id),
    maxOutputTokens,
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
    messages,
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
