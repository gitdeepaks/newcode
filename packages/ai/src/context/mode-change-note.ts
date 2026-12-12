import { getModeConfig, type Mode } from "../modes";
import type { ToolName } from "../tools/specs";

/** Tells the model that the user changed mode, and what that changes. */
export function modeChangeNote(from: Mode, to: Mode): string {
  const before = getModeConfig(from);
  const after = getModeConfig(to);
  const lost = without(before.allowedTools, after.allowedTools);
  const gained = without(after.allowedTools, before.allowedTools);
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

function without(
  tools: readonly ToolName[],
  excluded: readonly ToolName[],
): ToolName[] {
  return tools.filter((tool) => !excluded.includes(tool));
}
