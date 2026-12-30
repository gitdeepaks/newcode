import { z } from "zod";
import {
  availableCodingModelIdSchema,
  type CodingModelConfig,
  type CodingModelId,
  getCodingModel,
} from "../models";
import { getModeConfig, type Mode, type ToolModel } from "../modes";
import { type ToolName, toolNameSchema, toolNames } from "../tools/specs";
import { pricesFor } from "../usage";
import { DEFINITION_NAME } from "./definition-name";

export const MAX_PROMPT_CHARS = 12_000;
export const MAX_DESCRIPTION_CHARS = 200;

/** What an Agent File's agent is for. */
export const agentUses = ["main", "subagent", "all"] as const;

/** A child session keeps the file as JSON, and Postgres refuses these in it. */
const storableText = z
  .string()
  .min(1)
  .refine((text) => text.isWellFormed() && !text.includes("\0"), {
    message: "has a character that can't be stored",
  });

const globSchema = storableText.max(500);

/** The only paths it may change, and the only commands it may run. */
export const agentLimitsSchema = z.strictObject({
  edit: z.array(globSchema).max(100).optional(),
  bash: z.array(globSchema).max(100).optional(),
});
export type AgentLimits = z.infer<typeof agentLimitsSchema>;

/**
 * An agent from an Agent File, as the CLI sends it with each request and the
 * server checks it again (ADR-0020). It can only narrow: nothing in it gives
 * a permission.
 */
export const agentDefinitionSchema = z.strictObject({
  name: z.string().regex(DEFINITION_NAME),
  description: storableText.max(MAX_DESCRIPTION_CHARS),
  use: z.enum(agentUses),
  tools: z.array(toolNameSchema).min(1).max(toolNames.length),
  /** Null for the user's. */
  model: availableCodingModelIdSchema.nullable(),
  limits: agentLimitsSchema,
  prompt: storableText.max(MAX_PROMPT_CHARS),
});
export type AgentDefinition = z.infer<typeof agentDefinitionSchema>;

/**
 * On the reply to a chat request with an agent: its name. A server from before
 * them would work without its prompt and limits, and says nothing here.
 */
export const AGENT_HEADER = "x-newcode-agent";

/**
 * An agent from a file, as a request says it: the Main Agent of a chat, or a
 * subagent to start.
 */
export const agentSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("custom"),
    /** Whose file it is from: it decides which models it may name. */
    source: z.enum(["user", "project"]),
    definition: agentDefinitionSchema,
  }),
]);
export type CustomAgent = z.infer<typeof agentSchema>;

/**
 * The Mode an agent's work counts as: plan if plan has all of its tools, else
 * build. Worked out on both sides, so it can't disagree with the tools.
 */
export function baseModeOf(tools: readonly ToolName[]): Mode {
  const planTools: readonly ToolName[] = getModeConfig("plan").allowedTools;
  return tools.every((tool) => planTools.includes(tool)) ? "plan" : "build";
}

/** The tools an agent is given with this model, as `toolsFor` has a mode's. */
export function agentTools(
  { tools }: Pick<AgentDefinition, "tools">,
  model?: ToolModel,
  { runsSubagents = false }: { runsSubagents?: boolean } = {},
): ToolName[] {
  const allowed: readonly ToolName[] = getModeConfig(
    baseModeOf(tools),
  ).allowedTools;
  return allowed.filter(
    (tool) =>
      tools.includes(tool) &&
      (tool !== "apply_patch" || model?.capabilities.applyPatch === true) &&
      (tool !== "task" || runsSubagents),
  );
}

/**
 * The model an agent runs on, and why if it isn't the one its file names. A
 * project's file can only save the user credits: it gets the user's model
 * where its own is another provider's, or costs more in any price. The user's
 * own file may name any.
 */
export function agentModel(
  { source, definition }: CustomAgent,
  usersModelId: CodingModelId,
): { modelId: CodingModelId; note: string | null } {
  const { model: asked } = definition;
  if (asked === null || asked === usersModelId || source === "user") {
    return { modelId: asked ?? usersModelId, note: null };
  }
  const own = getCodingModel(asked);
  const users = getCodingModel(usersModelId);
  if (own.provider !== users.provider) {
    return {
      modelId: usersModelId,
      note: `${own.label} is another provider's`,
    };
  }
  return isDearer(own, users)
    ? { modelId: usersModelId, note: `${own.label} costs more than yours` }
    : { modelId: asked, note: null };
}

/** Whether a model costs the user more in any price, at any prompt length. */
function isDearer(one: CodingModelConfig, other: CodingModelConfig): boolean {
  const longPrompts = [one, other].flatMap(({ pricing }) =>
    pricing.longPrompt === undefined
      ? []
      : [pricing.longPrompt.aboveInputTokens + 1],
  );
  return [0, ...longPrompts].some((inputTokens) => {
    const ones = creditPrices(one, inputTokens);
    const others = creditPrices(other, inputTokens);
    return (
      ones.input > others.input ||
      ones.cacheRead > others.cacheRead ||
      ones.cacheWrite > others.cacheWrite ||
      ones.output > others.output
    );
  });
}

/** As users are charged. */
function creditPrices(model: CodingModelConfig, inputTokens: number) {
  const { input, cacheRead, cacheWrite, output } = pricesFor(
    model.pricing,
    inputTokens,
  );
  const share = 1 - model.creditCost.targetGrossMargin;
  return {
    input: input / share,
    cacheRead: cacheRead / share,
    cacheWrite: cacheWrite / share,
    output: output / share,
  };
}
