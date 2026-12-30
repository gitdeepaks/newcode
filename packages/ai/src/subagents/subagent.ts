import { z } from "zod";
import {
  type AgentDefinition,
  agentModel,
  agentSchema,
  agentTools,
  baseModeOf,
  type CustomAgent,
  MAX_DESCRIPTION_CHARS,
} from "../definitions/agent-definition";
import { DEFINITION_NAME } from "../definitions/definition-name";
import type { CodingModelId } from "../models";
import type { Mode, ToolModel } from "../modes";
import type { ToolName } from "../tools/specs";
import {
  getSubagentConfig,
  PARENT_ONLY_TOOLS,
  type SubagentName,
  subagentModelId,
  subagentSchema,
  subagentsIn,
  subagentTools,
} from "./registry";

/** A subagent to start: one of newcode's own, or one from an Agent File. */
export const startableSubagentSchema = z.union([
  subagentSchema,
  // The name of newcode's own is never another's.
  agentSchema.refine(
    ({ definition }) => !subagentSchema.safeParse(definition.name).success,
  ),
]);
export type Subagent = SubagentName | CustomAgent;

/** Custom subagents that a request may name: each costs tokens in it. */
export const MAX_LISTED_SUBAGENTS = 20;

/** What the main model is told of a custom subagent, to choose one. */
export const listedSubagentsSchema = z
  .array(
    z.strictObject({
      name: z
        .string()
        .regex(DEFINITION_NAME)
        .refine((name) => !subagentSchema.safeParse(name).success),
      description: z.string().min(1).max(MAX_DESCRIPTION_CHARS),
    }),
  )
  .max(MAX_LISTED_SUBAGENTS);
export type ListedSubagent = z.infer<typeof listedSubagentsSchema>[number];

/** What a subagent is and may do, whoever wrote it. */
export type SubagentTraits = {
  name: string;
  /** Whose prompt it works by. Null for one of newcode's own. */
  custom: CustomAgent | null;
  /** What its work counts as. */
  mode: Mode;
  /** The modes of the parent it can be started from. */
  startsIn: readonly Mode[];
  toolsFor: (model?: ToolModel) => ToolName[];
  /** Given the one its parent uses. */
  modelFor: (parentModelId: CodingModelId) => CodingModelId;
  maxRequests: number;
  maxReplyTokens: number;
};

/**
 * The one place where a custom subagent becomes like newcode's own. By its
 * Base Mode it has the limits of `explore` or `general`, and no more than they
 * does it get the tools that are its parent's: a subagent starts none, asks
 * nobody and publishes nothing.
 */
export function subagentTraits(subagent: Subagent): SubagentTraits {
  if (typeof subagent === "string") {
    const { mode, startsIn, maxRequests, maxReplyTokens } =
      getSubagentConfig(subagent);
    return {
      name: subagent,
      custom: null,
      mode,
      startsIn,
      toolsFor: (model) => subagentTools(subagent, model),
      modelFor: (parentModelId) => subagentModelId(subagent, parentModelId),
      maxRequests,
      maxReplyTokens,
    };
  }
  const { definition } = subagent;
  const mode = baseModeOf(definition.tools);
  const alike = getSubagentConfig(mode === "plan" ? "explore" : "general");
  return {
    name: definition.name,
    custom: subagent,
    mode,
    startsIn: alike.startsIn,
    toolsFor: (model) =>
      agentTools(definition, model).filter(
        (tool) => !PARENT_ONLY_TOOLS.includes(tool),
      ),
    modelFor: (parentModelId) => agentModel(subagent, parentModelId).modelId,
    maxRequests: alike.maxRequests,
    maxReplyTokens: alike.maxReplyTokens,
  };
}

/** Who has all of these can do what `apply_patch` does. */
const PATCHES_BY_OTHER_MEANS: readonly ToolName[] = [
  "write_file",
  "edit_file",
  "delete_file",
];

/** Why a subagent can't be started. */
export type NotStartable = {
  why: string;
  /** For the model, which can do something else then. */
  instead?: string;
};

/** For the model, which gets both. */
export const toModelText = ({ why, instead }: NotStartable) =>
  instead === undefined ? why : `${why} ${instead}`;

/**
 * Why a subagent can't be started from a mode, or by an agent from a file.
 * Null if it can. An Agent File can only narrow (ADR-0020), so its agent can't
 * have done by a subagent what it has no tool for. Reading comes with `task`,
 * and that is all that a subagent based on plan does.
 */
export function whyNotStartable(
  { name, custom, mode, startsIn, toolsFor }: SubagentTraits,
  parent: { mode: Mode; agent?: AgentDefinition | null },
): NotStartable | null {
  if (custom?.definition.use === "main") {
    return { why: `${name} is no subagent: its file says "use: main".` };
  }
  if (!startsIn.includes(parent.mode)) {
    return {
      why: `${name} isn't available in ${parent.mode} mode.`,
      instead: `Use ${subagentsIn(parent.mode).join(" or ")}.`,
    };
  }
  // Without apply_patch, which not every model has.
  if (toolsFor().length === 0) {
    return {
      why: `${name} can't be a subagent: it has no tool that one may have.`,
    };
  }
  const { agent = null } = parent;
  if (agent === null || mode === "plan") {
    return null;
  }
  const canPatch = PATCHES_BY_OTHER_MEANS.every((tool) =>
    agent.tools.includes(tool),
  );
  const missing = new Set([
    ...toolsFor(),
    ...toolsFor({ capabilities: { applyPatch: true } }),
  ])
    .values()
    .filter(
      (tool) =>
        !agent.tools.includes(tool) && !(tool === "apply_patch" && canPatch),
    )
    .toArray();
  return missing.length === 0
    ? null
    : {
        why: `The agent "${agent.name}" has no ${missing.join(", ")}, so it can't start ${name}, which has.`,
        instead:
          "Use explore to search, and do the rest yourself or tell the user what is needed.",
      };
}
