// Shared entry. Zod-only — safe to import from both server and client. No
// `node:*`, no `@ai-sdk/anthropic`, no React. The runners (Node/Bun) live in
// `newcode-ai/client`; the agent definition lives in `newcode-ai/server`.

export {
  type ChatError,
  chatErrorSchema,
  describeChatError,
  parseChatError,
} from "./chat-error";
export {
  nameFiles,
  type UndoNote,
  undoNoteSchema,
} from "./checkpoints/undo-note";
export {
  type CheckRun,
  type Checks,
  checkHistory,
  checksIn,
  checksSchema,
  describeFailure,
  describeOrigin,
} from "./checks/result";
export { type ChecksRule, checksRuleSchema } from "./checks/rule";
export { contextTokenBudget, shouldCompact } from "./context/budget";
export { withCallsAnswered } from "./context/unanswered-calls";
export {
  creditsForUsage,
  exactCredits,
  formatCredits,
  type ModelCost,
} from "./credits";
export {
  AGENT_HEADER,
  type AgentDefinition,
  type AgentLimits,
  agentModel,
  agentSchema,
  baseModeOf,
  type CustomAgent,
} from "./definitions/agent-definition";
export { DEFINITION_NAME } from "./definitions/definition-name";
export { trimDiff } from "./edits/file-diff";
export {
  type PatchOperation,
  parsePatch,
  pathsOfPatch,
} from "./edits/patch";
export { INIT_MODE, INIT_PROMPT } from "./init-prompt";
export {
  getSystemInstructions,
  type SystemInstructionsOptions,
} from "./instructions";
export { messageDataSchemas } from "./message-data";
export {
  type HistoryAnchor,
  type MessageMetadata,
  messageMetadataSchema,
} from "./message-metadata";
export {
  BEHIND_HEADER,
  isEmptyMessage,
  MAX_TITLE_CHARS,
  toStoredReply,
  withoutEmptyMessages,
} from "./messages";
export {
  type AnthropicReasoningEffort,
  anthropicReasoningEffortSchema,
  availableCodingModelIdSchema,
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
  PROVIDER_LABELS,
  savedCodingModelIdSchema,
} from "./models";
export * from "./modes";
export {
  type GuardedTool,
  guardedTools,
  type PermissionRule,
  permissionRuleSchema,
  permissionRulesSchema,
} from "./permissions/rule";
export {
  ENVIRONMENT_TREE_MAX_CHARS,
  INSTRUCTION_FILE_MAX_CHARS,
  PROJECT_INSTRUCTIONS_MAX_CHARS,
  type ProjectContext,
  type ProjectEnvironment,
  type ProjectInstruction,
  projectContextSchema,
} from "./project-context/schema";
export {
  affordableReplyTokens,
  creditsForCall,
  exactCreditsForCall,
  FRESH_CONTEXT_TOKENS,
  MIN_CONTINUED_REPLY_TOKENS,
  MIN_REPLY_TOKENS,
} from "./reply-limit";
export {
  SUBAGENT_LIMITS,
  type SubagentName,
  subagentNames,
  subagentSchema,
} from "./subagents/registry";
export {
  type ListedSubagent,
  listedSubagentsSchema,
  MAX_LISTED_SUBAGENTS,
  type Subagent,
  type SubagentTraits,
  startableSubagentSchema,
  subagentTraits,
  toModelText,
  whyNotStartable,
} from "./subagents/subagent";
export { withoutShownFiles } from "./tools/assert-seen";
export {
  allCodingTools,
  getCodingToolsForMode,
  modelOutputOf,
  storedCodingTools,
} from "./tools/registry";
export * from "./tools/specs";
export { latestTodos } from "./tools/todos";
export {
  addUsage,
  NO_USAGE,
  type TokenUsage,
  tokenUsageSchema,
  toTokenUsage,
  usageCostUsd,
} from "./usage";
