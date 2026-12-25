import { z } from "zod";
import { type CodingModelId, cheapModel, getCodingModel } from "../models";
import { getModeConfig, type Mode, type ToolModel } from "../modes";
import type { ToolName } from "../tools/specs";

/** The agents the main agent can give work to, with `task` (ADR-0002). */
export const subagentNames = ["explore", "general"] as const;
export const subagentSchema = z.enum(subagentNames);
export type SubagentName = z.infer<typeof subagentSchema>;

/**
 * How much subagents may do. The numbers are estimates, to be set again
 * after real use.
 */
export const SUBAGENT_LIMITS = {
  /** Explores that run at the same time; the next one waits. */
  parallelExplores: 3,
  /** Subagents one turn may start. */
  perTurn: 10,
  /** Characters of a report that reach the parent. */
  reportChars: 8_000,
  /** Changed files named in a result; the rest are counted. */
  listedFiles: 50,
} as const;

type SubagentConfig = {
  /** The mode its work counts as: what it is stored under, and allowed. */
  mode: Mode;
  /** The modes of the parent it can be started from. */
  startsIn: readonly Mode[];
  tools: readonly ToolName[];
  model: "cheap" | "parent";
  /** Chat requests it may make. The last one must write the report. */
  maxRequests: number;
  /** The longest reply in one request, in tokens. */
  maxReplyTokens: number;
  instructions: {
    purpose: string;
    constraints: readonly string[];
    finish: string;
  };
};

/** What `general` leaves to its parent: delegating, asking and publishing. */
const PARENT_ONLY_TOOLS: readonly ToolName[] = [
  "task",
  "question",
  "todo_write",
  "git_commit",
  "git_push",
];

const ON_YOUR_OWN =
  "You see nothing of the conversation your work came from, and you can't ask anyone. Where the brief leaves something open, decide yourself and say so in your report.";

const REPORT_LENGTH =
  "Put the conclusion first and keep the whole report under 5,000 characters: a longer one is cut at the end.";

const subagents: Record<SubagentName, SubagentConfig> = {
  explore: {
    mode: "plan",
    startsIn: ["build", "plan"],
    tools: [
      "read_file",
      "list_directory",
      "glob",
      "grep",
      "git_status",
      "git_diff",
    ],
    model: "cheap",
    maxRequests: 30,
    maxReplyTokens: 16_000,
    instructions: {
      purpose:
        "Find what the brief asks for in this codebase and report where it is.",
      constraints: [
        "You only read; nothing you do changes the project.",
        "Search wide with several greps and globs in one step, then read only the parts that settle the question.",
        ON_YOUR_OWN,
      ],
      finish: `When you finish, report what you found, each finding with its file path and line. Say what you looked for and didn't find. ${REPORT_LENGTH}`,
    },
  },
  general: {
    mode: "build",
    startsIn: ["build"],
    tools: getModeConfig("build").allowedTools.filter(
      (tool) => !PARENT_ONLY_TOOLS.includes(tool),
    ),
    model: "parent",
    maxRequests: 60,
    maxReplyTokens: 32_000,
    instructions: {
      purpose: "Do the piece of work in the brief, all of it and nothing more.",
      constraints: [
        "Prefer the smallest correct change.",
        "Leave committing and pushing to the agent that gave you this work.",
        ON_YOUR_OWN,
      ],
      finish: `When you finish, report what you changed, how you checked it, and what is left to do. ${REPORT_LENGTH}`,
    },
  },
};

export function getSubagentConfig(agent: SubagentName): SubagentConfig {
  return subagents[agent];
}

/** The tools an agent has with this model; `apply_patch` as in a mode. */
export function subagentTools(
  agent: SubagentName,
  model?: ToolModel,
): ToolName[] {
  return getSubagentConfig(agent).tools.filter(
    (tool) => tool !== "apply_patch" || model?.capabilities.applyPatch === true,
  );
}

/** The model an agent runs on, given the one its parent uses. */
export function subagentModelId(
  agent: SubagentName,
  parentModelId: CodingModelId,
): CodingModelId {
  return getSubagentConfig(agent).model === "parent"
    ? parentModelId
    : cheapModel(getCodingModel(parentModelId)).id;
}

/** The agents that can be started from a mode. */
export function subagentsIn(mode: Mode): SubagentName[] {
  return subagentNames.filter((agent) =>
    getSubagentConfig(agent).startsIn.includes(mode),
  );
}
