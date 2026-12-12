import { createAnthropic } from "@ai-sdk/anthropic";
import {
  createOpenAI,
  type OpenAILanguageModelResponsesOptions,
} from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import {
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
 * OpenAI options for a reasoning effort. `forceReasoning` because the SDK
 * goes by name prefix to tell which models reason, and drops the effort for
 * ones newer than itself, such as GPT-6.
 */
export function openaiReasoning(effort: OpenAIReasoningEffort) {
  return {
    openai: {
      forceReasoning: true,
      reasoningEffort: effort,
    } satisfies OpenAILanguageModelResponsesOptions,
  };
}
