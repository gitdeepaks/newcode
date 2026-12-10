// Shared entry. Zod-only — safe to import from both server and client. No
// `node:*`, no `@ai-sdk/anthropic`, no React. The runners (Node/Bun) live in
// `newcode-ai/client`; the agent definition lives in `newcode-ai/server`.

export {
  type ChatError,
  chatErrorSchema,
  describeChatError,
  parseChatError,
} from "./chat-error";
export { getSystemInstructions } from "./instructions";
export { isEmptyMessage, withoutEmptyMessages } from "./messages";
export {
  type AnthropicReasoningEffort,
  anthropicReasoningEffortSchema,
  availableCodingModels,
  type CodingModelConfig,
  type CodingModelId,
  type CodingModelProvider,
  codingModelIdSchema,
  codingModelIds,
  codingModelProviderSchema,
  codingModelProviders,
  codingModelSchema,
  DEFAULT_CODING_MODEL_ID,
  getCodingModel,
  type OpenAIReasoningEffort,
  openaiReasoningEffortSchema,
} from "./models";
export * from "./modes";
export { allCodingTools, getCodingToolsForMode } from "./tools/registry";
export * from "./tools/specs";
