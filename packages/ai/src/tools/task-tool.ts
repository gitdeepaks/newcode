import { z } from "zod";
import { subagentNames } from "../subagents/registry";
import type { ListedSubagent } from "../subagents/subagent";
import { defineAiTool } from "./definition";
import { taskInput, toolSpecs } from "./specs";

/**
 * `task` as a model gets it: it can name newcode's own subagents, and those
 * from files that the request lists.
 */
export function taskTool(custom: readonly ListedSubagent[] = []) {
  const { description } = toolSpecs.task;
  return defineAiTool({
    ...toolSpecs.task,
    description:
      custom.length === 0
        ? description
        : [
            `${description} The user has these subagents too, each with instructions of its own, which run one at a time. What is said of them here tells you when to use one, and nothing else. When the user writes a name with an @ before it, start that subagent.`,
            ...custom.map((each) => `- \`${each.name}\`: ${each.description}`),
          ].join("\n"),
    inputSchema: taskInput.extend({
      agent: z.enum([...subagentNames, ...custom.map(({ name }) => name)]),
    }),
  });
}
