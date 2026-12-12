import { z } from "zod";

export const codingModelProviders = ["anthropic", "openai"] as const;

export const codingModelIds = [
  "gpt-5.5",
  "gpt-5.5-pro",
  "gpt-5.4",
  "gpt-5.4-pro",
  "claude-sonnet-4-6",
  "claude-haiku-4-5",
  "gpt-5.1",
  "gpt-6-luna",
] as const;

export const codingModelProviderSchema = z.enum(codingModelProviders);
export const codingModelIdSchema = z.enum(codingModelIds);

/** Anthropic's `effort` levels. Not every model accepts every level. */
export const anthropicReasoningEffortSchema = z.enum([
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

/** OpenAI's `reasoningEffort` levels. Not every model accepts every level. */
export const openaiReasoningEffortSchema = z.enum([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);

const codingModelFields = {
  id: codingModelIdSchema,
  /** The id sent to the provider. Never an alias for a different model. */
  apiModelId: z.string().min(1),
  label: z.string(),
  description: z.string(),
  limits: z.object({
    /** The provider's context window (input plus output), in tokens. */
    contextTokens: z.number().int().positive(),
    /** The provider's largest `max_tokens` for one response. */
    maxOutputTokens: z.number().int().positive(),
  }),
  capabilities: z.object({
    /** Thinks or reasons before answering when asked to. */
    reasoning: z.boolean(),
    /** Accepts image input. */
    vision: z.boolean(),
    /**
     * Needs explicit cache breakpoints (Anthropic `cacheControl`). OpenAI
     * caches prompt prefixes automatically, so its models leave this off.
     */
    promptCache: z.boolean(),
  }),
  pricing: z.object({
    inputUsdPerMillionTokens: z.number().positive(),
    /** Price of input read from the prompt cache. */
    cachedInputUsdPerMillionTokens: z.number().positive().optional(),
    /** Price of input written to the prompt cache (Anthropic, 5-minute TTL). */
    cacheWriteUsdPerMillionTokens: z.number().positive().optional(),
    outputUsdPerMillionTokens: z.number().positive(),
  }),
  creditCost: z.object({
    minimumCredits: z.number().int().positive(),
    usdPerCredit: z.number().positive(),
    targetGrossMargin: z.number().min(0).max(1),
  }),
};

export const codingModelSchema = z.discriminatedUnion("provider", [
  z.object({
    ...codingModelFields,
    provider: z.literal("anthropic"),
    /** Adaptive thinking at this effort; null leaves thinking off. */
    defaultReasoningEffort: anthropicReasoningEffortSchema.nullable(),
  }),
  z.object({
    ...codingModelFields,
    provider: z.literal("openai"),
    /** The `reasoningEffort` sent with every request. */
    defaultReasoningEffort: openaiReasoningEffortSchema.nullable(),
  }),
]);

export type CodingModelProvider = z.infer<typeof codingModelProviderSchema>;
export type CodingModelId = z.infer<typeof codingModelIdSchema>;
export type CodingModelConfig = z.infer<typeof codingModelSchema>;
export type AnthropicReasoningEffort = z.infer<
  typeof anthropicReasoningEffortSchema
>;
export type OpenAIReasoningEffort = z.infer<typeof openaiReasoningEffortSchema>;

// Limits and prices: OpenAI's model and pricing pages
// (developers.openai.com/api/docs/models/<id>, /api/docs/pricing; standard
// tier, input up to 272k tokens) and Anthropic's Models API, read 2026-12-10
// (gpt-6-luna: 2026-12-12).
export const availableCodingModels = [
  {
    id: "gpt-5.5",
    apiModelId: "gpt-5.5",
    provider: "openai",
    label: "GPT-5.5",
    description: "Default OpenAI coding model for agentic coding tasks.",
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 5,
      cachedInputUsdPerMillionTokens: 0.5,
      outputUsdPerMillionTokens: 30,
    },
    creditCost: {
      minimumCredits: 8,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "gpt-5.5-pro",
    apiModelId: "gpt-5.5-pro",
    provider: "openai",
    label: "GPT-5.5 Pro",
    description: "Higher-capability OpenAI coding model for complex tasks.",
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    defaultReasoningEffort: "high",
    pricing: {
      inputUsdPerMillionTokens: 30,
      outputUsdPerMillionTokens: 180,
    },
    creditCost: {
      minimumCredits: 180,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "gpt-5.4",
    apiModelId: "gpt-5.4",
    provider: "openai",
    label: "GPT-5.4",
    description: "Previous-generation OpenAI coding model.",
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    // The API default is "none"; coding needs some reasoning.
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 2.5,
      cachedInputUsdPerMillionTokens: 0.25,
      outputUsdPerMillionTokens: 15,
    },
    creditCost: {
      minimumCredits: 8,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "gpt-5.4-pro",
    apiModelId: "gpt-5.4-pro",
    provider: "openai",
    label: "GPT-5.4 Pro",
    description: "Previous-generation higher-capability OpenAI model.",
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 30,
      outputUsdPerMillionTokens: 180,
    },
    creditCost: {
      minimumCredits: 180,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "claude-sonnet-4-6",
    apiModelId: "claude-sonnet-4-6",
    provider: "anthropic",
    label: "Claude Sonnet 4.6",
    description: "Default coding model for agentic coding tasks.",
    limits: { contextTokens: 1_000_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: true },
    defaultReasoningEffort: "high",
    pricing: {
      inputUsdPerMillionTokens: 3,
      // Anthropic: cache reads 0.1x input, 5-minute cache writes 1.25x.
      cachedInputUsdPerMillionTokens: 0.3,
      cacheWriteUsdPerMillionTokens: 3.75,
      outputUsdPerMillionTokens: 15,
    },
    creditCost: {
      minimumCredits: 25,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "gpt-5.1",
    apiModelId: "gpt-5.1",
    provider: "openai",
    label: "GPT-5.1",
    description: "Older OpenAI model, deprecated by OpenAI.",
    limits: { contextTokens: 400_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    // The API default is "none"; coding needs some reasoning.
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 1.25,
      cachedInputUsdPerMillionTokens: 0.125,
      outputUsdPerMillionTokens: 10,
    },
    creditCost: {
      minimumCredits: 8,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "claude-haiku-4-5",
    apiModelId: "claude-haiku-4-5",
    provider: "anthropic",
    label: "Claude Haiku 4.5",
    description: "Fast Anthropic model for lighter coding tasks.",
    limits: { contextTokens: 200_000, maxOutputTokens: 64_000 },
    // Haiku 4.5 rejects `effort` and has no adaptive thinking (only a fixed
    // thinking budget), so it runs without thinking.
    capabilities: { reasoning: false, vision: true, promptCache: true },
    defaultReasoningEffort: null,
    pricing: {
      inputUsdPerMillionTokens: 1,
      // Anthropic: cache reads 0.1x input, 5-minute cache writes 1.25x.
      cachedInputUsdPerMillionTokens: 0.1,
      cacheWriteUsdPerMillionTokens: 1.25,
      outputUsdPerMillionTokens: 5,
    },
    creditCost: {
      minimumCredits: 8,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    // Replaced gpt-5-nano, which OpenAI shut down on 2026-12-11.
    id: "gpt-6-luna",
    apiModelId: "gpt-6-luna",
    provider: "openai",
    label: "GPT-6 Luna",
    description: "Lowest-cost OpenAI model for quick lightweight turns.",
    // At most 922k input tokens.
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    // The API default, made explicit.
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 0.1,
      cachedInputUsdPerMillionTokens: 0.01,
      cacheWriteUsdPerMillionTokens: 0.125,
      outputUsdPerMillionTokens: 0.5,
    },
    creditCost: {
      minimumCredits: 1,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
] as const satisfies readonly CodingModelConfig[];

export const DEFAULT_CODING_MODEL_ID = "gpt-5.5" satisfies CodingModelId;

export function getCodingModel(modelId: CodingModelId): CodingModelConfig {
  const model = availableCodingModels.find(
    (candidate) => candidate.id === modelId,
  );
  if (!model) {
    throw new Error(`Unknown coding model: ${modelId}`);
  }
  return model;
}
