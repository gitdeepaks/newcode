import { z } from "zod";

/**
 * The tools that a rule can name. `read_file` stands for every tool that
 * gives the model a file's content.
 */
export const guardedTools = [
  "read_file",
  "bash",
  "write_file",
  "edit_file",
  "delete_file",
] as const;
export type GuardedTool = (typeof guardedTools)[number];

/**
 * One rule of the user's, in their own config or held for a Session. Never
 * read from a project: a cloned repository would decide for them (ADR-0016).
 */
export const permissionRuleSchema = z.strictObject({
  effect: z.enum(["allow", "ask", "deny"]),
  tool: z.enum(guardedTools),
  /**
   * For `bash`, a command, where `*` stands for anything. For the others, a
   * path from the Workspace root as a glob, such as `migrations/**`.
   */
  match: z.string().min(1).default("*"),
});
export type PermissionRule = z.infer<typeof permissionRuleSchema>;

export const permissionRulesSchema = z.array(permissionRuleSchema);

/** Why a rule stops a call. */
export const BY_RULE = "your permission rules say so";
export const ASK_BY_RULE = "your permission rules say to ask";

/** The rule that allows exactly this command or path. */
export function allowExactly(tool: GuardedTool, text: string): PermissionRule {
  const special = tool === "bash" ? /[\\*]/g : /[\\*?[\]{}!]/g;
  return { effect: "allow", tool, match: text.replace(special, "\\$&") };
}

/** `git push *` covers `git push` too. */
export function matchesCommand(match: string, text: string): boolean {
  const parts = match.match(/\\[\s\S]|\*|[^\\*]+|\\/g) ?? [];
  const pattern = parts
    .map((part) =>
      part === "*"
        ? "[\\s\\S]*"
        : RegExp.escape(/^\\[\\*]$/.test(part) ? part.slice(1) : part),
    )
    .join("");
  const isPrefix = /[^\\] \*$/.test(match);
  return (
    new RegExp(`^${pattern}$`).test(text) ||
    (isPrefix && matchesCommand(match.slice(0, -2), text))
  );
}
