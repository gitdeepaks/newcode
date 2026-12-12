import {
  type AnthropicLanguageModelOptions,
  createAnthropic,
} from "@ai-sdk/anthropic";
import {
  createOpenAI,
  type OpenAILanguageModelResponsesOptions,
} from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import {
  type AnthropicReasoningEffort,
  type CodingModelId,
  type CodingModelProvider,
  getCodingModel,
  type OpenAIReasoningEffort,
} from "./models";
import type { ProviderTimeouts } from "./provider-retry";

/**
 * Silence limits for a streamed reply. Both providers send a first event as
 * soon as they accept the request. After that Anthropic pings while the
 * model thinks; OpenAI can send nothing until its reasoning ends, so it gets
 * longer.
 */
export const STREAMING_TIMEOUTS = {
  anthropic: { firstByteMs: 90_000, idleMs: 90_000 },
  openai: { firstByteMs: 90_000, idleMs: 300_000 },
} satisfies Record<CodingModelProvider, ProviderTimeouts>;

/**
 * For a reply that isn't streamed: nothing arrives until all of it is
 * written, so the first byte takes as long as the whole answer.
 */
export const WHOLE_REPLY_TIMEOUTS: ProviderTimeouts = {
  firstByteMs: 180_000,
  idleMs: 60_000,
};

/**
 * The provider model for a registry entry, under its real API id (C4).
 * `fetch` is the HTTP client the provider calls.
 */
export function createCodingLanguageModel(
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

/**
 * Anthropic options for adaptive thinking at an effort.
 *
 * - `display`: the 5.5 models hide their thinking by default, and the CLI
 *   shows it.
 * - `blockBinding`: these models tie each thinking block to everything sent
 *   before it, and can reject the request if that changed. Here it does:
 *   compaction and pruning rewrite history, and switching mode changes the
 *   system prompt and tools. Dropping the stale thinking keeps the turn going.
 */
export function anthropicReasoning(effort: AnthropicReasoningEffort) {
  return {
    anthropic: {
      thinking: {
        type: "adaptive",
        display: "summarized",
        blockBinding: { prefixMismatchBehavior: "drop_block" },
      },
      effort,
    } satisfies AnthropicLanguageModelOptions,
  };
}

/** OpenAI options for a reasoning effort. */
export function openaiReasoning(effort: OpenAIReasoningEffort) {
  return {
    openai: {
      reasoningEffort: effort,
    } satisfies OpenAILanguageModelResponsesOptions,
  };
}
