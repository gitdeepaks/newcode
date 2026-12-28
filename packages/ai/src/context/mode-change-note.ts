import { getModeConfig, type Mode, toolsFor } from "../modes";
import type { ToolName } from "../tools/specs";

/** Tells the model that the user changed mode, and what that changes. */
export function modeChangeNote(from: Mode, to: Mode): string {
  const before = getModeConfig(from);
  const after = getModeConfig(to);
  // The tools every model gets: the note doesn't know which model reads it.
  const lost = without(toolsFor(from), toolsFor(to));
  const gained = without(toolsFor(to), toolsFor(from));
  return [
    "<mode_change>",
    `The user switched from ${before.label} to ${after.label} mode.`,
    ...(lost.length === 0
      ? []
      : [
          `Everything you did before this point was in ${before.label} mode and was allowed there, so don't apologize for it. From now on you can't use ${lost.join(", ")}.`,
        ]),
    ...(gained.length === 0
      ? []
      : [`From now on you can also use ${gained.join(", ")}.`]),
    "</mode_change>",
  ].join("\n");
}

/** Who a message is for: a mode, or an agent from a file, by its name. */
export type Addressee = { mode: Mode; agent: string | null };

/**
 * Tells the model that an agent from a file took over, or gave way. Its file
 * isn't kept with the history, so the note can't name what changed.
 */
export function agentChangeNote(from: Addressee, to: Addressee): string {
  return [
    "<agent_change>",
    `The user switched from ${named(from)} to ${named(to)}.`,
    `Everything before this point was done as ${named(from)} and was allowed there, so don't apologize for it. From now on follow your system prompt as it is now, and use only the tools it names.`,
    "</agent_change>",
  ].join("\n");
}

const named = ({ mode, agent }: Addressee) =>
  agent === null ? `${getModeConfig(mode).label} mode` : `the agent "${agent}"`;

function without(
  tools: readonly ToolName[],
  excluded: readonly ToolName[],
): ToolName[] {
  return tools.filter((tool) => !excluded.includes(tool));
}
