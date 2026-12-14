import path from "node:path";
import { z } from "zod";
import { bashInput } from "../tools/specs";
import {
  type AssessedCommand,
  assessChangedFile,
  assessScript,
  type Place,
  type Risk,
} from "./command-risk";
import {
  type GuardedTool,
  guardedTools,
  matchesCommand,
  type PermissionRule,
} from "./rule";

/** One thing to ask about. */
export type PermissionQuestion = {
  /** The command or the path. */
  text: string;
  reason: string;
  /** Whether a rule can allow it from now on. */
  canRemember: boolean;
};

export type Permission =
  | { effect: "allow" }
  | {
      effect: "ask";
      tool: GuardedTool;
      /** The whole script, or the path. */
      subject: string;
      questions: PermissionQuestion[];
    }
  | { effect: "deny"; text: string; reason: string };

const guardedToolSchema = z.enum(guardedTools);
const fileInputSchema = z.object({ path: z.string() });

const BY_RULE = "your permission rules say so";
const ASK_BY_RULE = "your permission rules say to ask";

/**
 * What the rules and newcode's own list say about a tool call. The last rule
 * that matches wins; without one, newcode's list decides, and what isn't on
 * it runs. Each command of a script is decided by itself, and the strictest
 * answer counts. No rule allows what newcode never runs.
 */
export function evaluatePermission(
  rules: readonly PermissionRule[],
  place: Place,
  toolName: string,
  input: unknown,
): Permission {
  const tool = guardedToolSchema.safeParse(toolName);
  if (!tool.success) {
    return { effect: "allow" };
  }
  const ownRules = rules.filter((rule) => rule.tool === tool.data);
  // The tool itself refuses input it can't read.
  if (tool.data === "bash") {
    const parsed = bashInput.safeParse(input);
    return parsed.success
      ? evaluateScript(ownRules, place, parsed.data.command)
      : { effect: "allow" };
  }
  const parsed = fileInputSchema.safeParse(input);
  return parsed.success
    ? evaluateFile(ownRules, place, tool.data, parsed.data.path)
    : { effect: "allow" };
}

function evaluateFile(
  rules: readonly PermissionRule[],
  place: Place,
  tool: GuardedTool,
  named: string,
): Permission {
  const absolute = path.resolve(place.root, named);
  const text = path.relative(place.root, absolute).split(path.sep).join("/");
  const rule = rules.findLast(
    ({ match }) => match === "*" || new Bun.Glob(match).match(text),
  );
  const risk =
    rule === undefined
      ? assessChangedFile(absolute, place)
      : riskOfRule(rule.effect);
  return combine(tool, text, [{ text, risk, canRemember: true }]);
}

function evaluateScript(
  rules: readonly PermissionRule[],
  place: Place,
  script: string,
): Permission {
  const commands = assessScript(script, place);
  if (commands === null) {
    const rule = rules.findLast(({ match }) => match === "*");
    const risk =
      rule === undefined
        ? ({
            effect: "ask",
            reason: "is too complex for newcode to read",
          } satisfies Risk)
        : riskOfRule(rule.effect);
    return combine("bash", script, [
      { text: script, risk, canRemember: false },
    ]);
  }
  return combine(
    "bash",
    script,
    commands.map((command) => ({
      text: command.text,
      risk: riskOfCommand(rules, command),
      canRemember: command.isExact,
    })),
  );
}

function riskOfCommand(
  rules: readonly PermissionRule[],
  { text, startsToo, risk, isExact }: AssessedCommand,
): Risk | null {
  if (risk?.effect === "deny") {
    return risk;
  }
  const rule = rules.findLast(({ effect, match }) =>
    effect === "allow"
      ? match === "*" || (isExact && matchesCommand(match, text))
      : [text, ...startsToo].some((each) => matchesCommand(match, each)),
  );
  return rule === undefined ? risk : riskOfRule(rule.effect);
}

function riskOfRule(effect: PermissionRule["effect"]): Risk | null {
  switch (effect) {
    case "allow":
      return null;
    case "ask":
      return { effect, reason: ASK_BY_RULE };
    case "deny":
      return { effect, reason: BY_RULE };
  }
}

/** `deny` over `ask` over `allow`. */
function combine(
  tool: GuardedTool,
  subject: string,
  parts: readonly { text: string; risk: Risk | null; canRemember: boolean }[],
): Permission {
  const questions = new Map<string, PermissionQuestion>();
  for (const { text, risk, canRemember } of parts) {
    if (risk?.effect === "deny") {
      return { effect: "deny", text, reason: risk.reason };
    }
    if (risk !== null) {
      // The same command can run in two places, where it does something else.
      const same = questions.get(text);
      questions.set(text, {
        text,
        reason:
          same === undefined || same.reason.includes(risk.reason)
            ? (same?.reason ?? risk.reason)
            : `${same.reason}, and ${risk.reason}`,
        canRemember: canRemember && same?.canRemember !== false,
      });
    }
  }
  return questions.size === 0
    ? { effect: "allow" }
    : { effect: "ask", tool, subject, questions: [...questions.values()] };
}
