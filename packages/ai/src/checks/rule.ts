import { z } from "zod";
import type { FoundCheck } from "./find-checks";

const allowedCommandSchema = z.object({
  command: z.string(),
  folder: z.string(),
  script: z.string().nullable(),
});

/**
 * The user's answer to whether a project's checks may run, for their own
 * config file. The effects are those of Permissions (`docs/next_level.md`,
 * Day 6), which can read this as one more source of rules.
 */
export const checksRuleSchema = z.discriminatedUnion("effect", [
  z.object({
    effect: z.literal("allow"),
    /** Exactly what the user was shown. Anything else asks again. */
    commands: z.array(allowedCommandSchema),
  }),
  z.object({ effect: z.literal("deny") }),
]);
export type ChecksRule = z.infer<typeof checksRuleSchema>;

/** What the rule says about these checks, and which it doesn't cover. */
export function evaluateChecks(
  rule: ChecksRule | null,
  checks: readonly FoundCheck[],
): { effect: "allow" | "deny" | "ask"; unknown: FoundCheck[] } {
  if (rule?.effect === "deny") {
    return { effect: "deny", unknown: [] };
  }
  const allowed = rule === null ? [] : rule.commands;
  const unknown = checks.filter(
    (check) =>
      !allowed.some(
        ({ command, folder, script }) =>
          command === check.command &&
          folder === check.folder &&
          script === check.script,
      ),
  );
  return { effect: unknown.length === 0 ? "allow" : "ask", unknown };
}

/** The rule once the user also allows `checks`. */
export function allowChecks(
  rule: ChecksRule | null,
  checks: readonly FoundCheck[],
): ChecksRule {
  const earlier = rule?.effect === "allow" ? rule.commands : [];
  return {
    effect: "allow",
    commands: [
      // A script that changed replaces what it was.
      ...earlier.filter(
        ({ command, folder }) =>
          !checks.some(
            (check) => check.command === command && check.folder === folder,
          ),
      ),
      ...checks.map(({ command, folder, script }) => ({
        command,
        folder,
        script,
      })),
    ],
  };
}
