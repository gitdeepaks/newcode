import { z } from "zod";

export const codingModelProviders = ["anthropic", "openai"] as const;

export const codingModelIds = [
  "gpt-6.2-sol",
  "gpt-6.3-astra",
  "gpt-6.1-terra",
  "gpt-6-luna",
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-haiku-5-5",
] as const;

export const codingModelProviderSchema = z.enum(codingModelProviders);
export const codingModelIdSchema = z.enum(codingModelIds);

/** Models that left the registry, and who takes over: same provider, same role. */
const RETIRED_MODEL_SUCCESSORS = new Map<string, CodingModelId>([
  ["gpt-5.5", "gpt-6.2-sol"],
  ["gpt-5.5-pro", "gpt-6.3-astra"],
  ["gpt-5.4", "gpt-6.2-sol"],
  ["gpt-5.4-pro", "gpt-6.3-astra"],
  ["gpt-5.1", "gpt-6.2-sol"],
  ["claude-sonnet-4-6", "claude-sonnet-5-5"],
  ["claude-haiku-4-5", "claude-haiku-5-5"],
]);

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
  "max",
]);

const codingModelFields = {
  id: codingModelIdSchema,
  /** The id sent to the provider. Never an alias for a different model. */
  apiModelId: z.string().min(1),
  label: z.string(),
  description: z.string(),
  /** Whether users can pick it. The server refuses chats on one that isn't. */
  available: z.boolean(),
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
    /** Price of input written to the prompt cache, at the shortest TTL. */
    cacheWriteUsdPerMillionTokens: z.number().positive().optional(),
    outputUsdPerMillionTokens: z.number().positive(),
    /**
     * Past `aboveInputTokens` of input, cached or not, the whole request
     * costs this many times more.
     */
    longPrompt: z
      .object({
        aboveInputTokens: z.number().int().positive(),
        /** Applies to uncached input, cache reads and cache writes. */
        inputMultiplier: z.number().min(1),
        outputMultiplier: z.number().min(1),
      })
      .optional(),
  }),
  creditCost: z.object({
    /**
     * Covers the dearest single call: a full context budget written to the
     * cache, and the longest reply. Nothing charges it yet: every call costs
     * a flat 1 credit until per-token billing (sprint Day 5).
     */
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

/** Every GPT-6 model: past 272k input, 2x input and cache, 1.5x output. */
const OPENAI_LONG_PROMPT = {
  aboveInputTokens: 272_000,
  inputMultiplier: 2,
  outputMultiplier: 1.5,
};

// Limits and prices, read 2026-12-12: OpenAI's model and pricing pages
// (developers.openai.com/api/docs/models/<id>, /api/docs/pricing, standard
// tier) and Anthropic's model docs. OpenAI's window holds at most 922k input.
//
// Every model runs at "medium" effort, which both providers suggest as the
// starting point for agentic coding; the API defaults differ per model.
//
// GPT-6.3 Astra and Claude Opus 5.5 are unavailable until per-token billing:
// one call can cost $6.32 and $3.16, and is charged 1 credit ($0.02).
const codingModels = [
  {
    id: "gpt-6.2-sol",
    apiModelId: "gpt-6.2-sol",
    provider: "openai",
    label: "GPT-6.2 Sol",
    description: "Default model for everyday agentic coding.",
    available: true,
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 2,
      cachedInputUsdPerMillionTokens: 0.1,
      cacheWriteUsdPerMillionTokens: 2.5,
      outputUsdPerMillionTokens: 10,
      longPrompt: OPENAI_LONG_PROMPT,
    },
    creditCost: {
      minimumCredits: 79,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "gpt-6.3-astra",
    apiModelId: "gpt-6.3-astra",
    provider: "openai",
    label: "GPT-6.3 Astra",
    description: "Most capable OpenAI model, for the hardest tasks.",
    available: false,
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 8,
      cachedInputUsdPerMillionTokens: 0.4,
      cacheWriteUsdPerMillionTokens: 10,
      outputUsdPerMillionTokens: 40,
      longPrompt: OPENAI_LONG_PROMPT,
    },
    creditCost: {
      minimumCredits: 316,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "gpt-6.1-terra",
    apiModelId: "gpt-6.1-terra",
    provider: "openai",
    label: "GPT-6.1 Terra",
    description: "Fast, efficient OpenAI model for smaller tasks.",
    available: true,
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 1,
      cachedInputUsdPerMillionTokens: 0.05,
      cacheWriteUsdPerMillionTokens: 1.25,
      outputUsdPerMillionTokens: 5,
      longPrompt: OPENAI_LONG_PROMPT,
    },
    creditCost: {
      minimumCredits: 40,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "gpt-6-luna",
    apiModelId: "gpt-6-luna",
    provider: "openai",
    label: "GPT-6 Luna",
    description: "Lowest-cost OpenAI model for quick lightweight turns.",
    available: true,
    limits: { contextTokens: 1_050_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: false },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 0.1,
      cachedInputUsdPerMillionTokens: 0.01,
      cacheWriteUsdPerMillionTokens: 0.125,
      outputUsdPerMillionTokens: 0.5,
      longPrompt: OPENAI_LONG_PROMPT,
    },
    creditCost: {
      minimumCredits: 4,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "claude-sonnet-5-5",
    apiModelId: "claude-sonnet-5-5",
    provider: "anthropic",
    label: "Claude Sonnet 5.5",
    description: "Balanced Anthropic model for everyday agentic coding.",
    available: true,
    limits: { contextTokens: 1_000_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: true },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 2,
      cachedInputUsdPerMillionTokens: 0.1,
      cacheWriteUsdPerMillionTokens: 2.5,
      outputUsdPerMillionTokens: 10,
    },
    creditCost: {
      minimumCredits: 79,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "claude-opus-5-5",
    apiModelId: "claude-opus-5-5",
    provider: "anthropic",
    label: "Claude Opus 5.5",
    description: "Most capable Anthropic model here, for complex tasks.",
    available: false,
    limits: { contextTokens: 1_000_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: true },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 4,
      cachedInputUsdPerMillionTokens: 0.2,
      cacheWriteUsdPerMillionTokens: 5,
      outputUsdPerMillionTokens: 20,
    },
    creditCost: {
      minimumCredits: 158,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
  {
    id: "claude-haiku-5-5",
    apiModelId: "claude-haiku-5-5",
    provider: "anthropic",
    label: "Claude Haiku 5.5",
    description: "Lowest-cost Anthropic model for lighter coding tasks.",
    available: true,
    limits: { contextTokens: 1_000_000, maxOutputTokens: 128_000 },
    capabilities: { reasoning: true, vision: true, promptCache: true },
    defaultReasoningEffort: "medium",
    pricing: {
      inputUsdPerMillionTokens: 0.1,
      cachedInputUsdPerMillionTokens: 0.01,
      cacheWriteUsdPerMillionTokens: 0.125,
      outputUsdPerMillionTokens: 0.5,
      longPrompt: {
        aboveInputTokens: 100_000,
        inputMultiplier: 5,
        outputMultiplier: 5,
      },
    },
    creditCost: {
      minimumCredits: 4,
      usdPerCredit: 0.02,
      targetGrossMargin: 0.7,
    },
  },
] as const satisfies readonly CodingModelConfig[];

/** The models users can pick. */
export const availableCodingModels: readonly CodingModelConfig[] =
  codingModels.filter((model) => model.available);

export const DEFAULT_CODING_MODEL_ID = "gpt-6.2-sol" satisfies CodingModelId;

export function getCodingModel(modelId: CodingModelId): CodingModelConfig {
  const model = codingModels.find((candidate) => candidate.id === modelId);
  if (!model) {
    throw new Error(`Unknown coding model: ${modelId}`);
  }
  return model;
}

/** The id of a model users can pick, for requests that will call it. */
export const availableCodingModelIdSchema = codingModelIdSchema.refine(
  (id) => getCodingModel(id).available,
  { error: "This model isn't available. Pick another with /model." },
);

/** Stands in for a saved model that is unavailable. */
const FALLBACK_MODEL_IDS = {
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-6.2-sol",
} satisfies Record<CodingModelProvider, CodingModelId>;

/**
 * A model id the user saved earlier. A retired one becomes its successor and
 * an unavailable one its stand-in, both from the same provider, so an update
 * never moves someone to a provider they didn't choose.
 */
export const savedCodingModelIdSchema = z
  .string()
  .transform((id) => RETIRED_MODEL_SUCCESSORS.get(id) ?? id)
  .pipe(codingModelIdSchema)
  .transform((id) => {
    const model = getCodingModel(id);
    return model.available ? id : FALLBACK_MODEL_IDS[model.provider];
  });
