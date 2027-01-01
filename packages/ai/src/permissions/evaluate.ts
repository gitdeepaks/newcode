import path from "node:path";
import { z } from "zod";
import { type PatchOperation, parsePatch } from "../edits/patch";
import { commandOfGitTool } from "../tools/git-tools";
import { applyPatchInput, bashInput } from "../tools/specs";
import {
  type AssessedCommand,
  assessChangedFile,
  assessScript,
  type Place,
  type Risk,
} from "./command-risk";
import { evaluateReading, evaluateSearch } from "./reading";
import type { NeedsAnswer } from "./risk";
import {
  ASK_BY_RULE,
  BY_RULE,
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
  /** It isn't done unless someone says yes: refused under `--yolo`. */
  needsAnswer?: NeedsAnswer;
};

export type Permission =
  | {
      effect: "allow";
      /** Real and named paths that may be shown even if they hold secrets. */
      secrets?: readonly string[];
      /** It runs outside the sandbox: see `runsOutside`. */
      outside?: true;
    }
  | {
      effect: "ask";
      tool: GuardedTool;
      /** The whole script, or the path. */
      subject: string;
      questions: PermissionQuestion[];
      /** After a yes it runs outside the sandbox. */
      outside?: true;
      /** The same as for "allow", after a yes. */
      secrets?: readonly string[];
    }
  | { effect: "deny"; text: string; reason: string };

const guardedToolSchema = z.enum(guardedTools);
const fileInputSchema = z.object({ path: z.string() });

const NO_SANDBOX = "isn't known to only read, and there is no sandbox";
const UNSURE = {
  "git-elsewhere":
    "runs git outside the project's root, and there is no sandbox",
  "sets-variable":
    "is in a script that sets a variable, and there is no sandbox",
};
const OUTSIDE = "and runs outside newcode's sandbox";

/**
 * Whether a call runs git commands that only read: those go by the settings of
 * the repository, which can name programs. Not if a rule allows everything.
 * For where there is no sandbox.
 */
export function readsWithGit(
  rules: readonly PermissionRule[],
  place: Place,
  tool: string,
  input: unknown,
): boolean {
  const parsed = bashInput.safeParse(input);
  const forAll = rules.findLast(
    (rule) => rule.tool === "bash" && rule.match === "*",
  );
  return (
    tool === "bash" &&
    parsed.success &&
    forAll?.effect !== "allow" &&
    (assessScript(parsed.data.command, place, { sandboxed: false })?.some(
      ({ isGit, readsOnly }) => isGit && readsOnly,
    ) ??
      false)
  );
}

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
  {
    sandboxed,
  }: {
    /** Without a sandbox, more is asked about (ADR-0017). */
    sandboxed: boolean;
  } = { sandboxed: true },
): Permission {
  const gitCommand = commandOfGitTool(toolName, input);
  if (gitCommand !== null) {
    // Judged as the command it stands for, under the rules for bash.
    return evaluatePermission(
      rules,
      place,
      "bash",
      { command: gitCommand },
      { sandboxed },
    );
  }
  if (toolName === "multi_edit") {
    return evaluatePermission(rules, place, "edit_file", input, { sandboxed });
  }
  if (toolName === "git_diff") {
    // Of a folder or everything, the tool leaves out what isn't to be shown.
    const parsed = fileInputSchema.safeParse(input);
    return parsed.success
      ? evaluateReading(rules, place, parsed.data.path, { mayBeGone: true })
      : { effect: "allow" };
  }
  if (toolName === "apply_patch") {
    return evaluatePatch(rules, place, input);
  }
  if (SEARCH_TOOLS.has(toolName)) {
    const parsed = fileInputSchema.safeParse(input);
    return parsed.success
      ? evaluateSearch(rules, place, parsed.data.path)
      : { effect: "allow" };
  }
  const tool = guardedToolSchema.safeParse(toolName);
  if (!tool.success) {
    return { effect: "allow" };
  }
  const ownRules = rules.filter((rule) => rule.tool === tool.data);
  // The tool itself refuses input it can't read.
  if (tool.data === "bash") {
    const parsed = bashInput.safeParse(input);
    return parsed.success
      ? evaluateScript(ownRules, place, parsed.data.command, sandboxed)
      : { effect: "allow" };
  }
  const parsed = fileInputSchema.safeParse(input);
  if (!parsed.success) {
    return { effect: "allow" };
  }
  const { path: file } = parsed.data;
  if (tool.data === "read_file") {
    return evaluateReading(rules, place, file);
  }
  const change = evaluateFile(ownRules, place, tool.data, file);
  // The others give the model the file too: its text when it hasn't read it,
  // and the lines around an edit. The diff is stored with the Session.
  return tool.data === "delete_file"
    ? change
    : allOf([change, evaluateReading(rules, place, file, { isChange: true })]);
}

/** They look through the folder they are given, also behind a link. */
const SEARCH_TOOLS: ReadonlySet<string> = new Set([
  "grep",
  "glob",
  "list_directory",
]);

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

/**
 * Each file of a patch, judged as the file tool that would make that change
 * would be: an added file as `write_file`, an updated one as `edit_file`, a
 * deleted one as `delete_file`, and a move as both of the last. A patch also
 * shows the files that it changes or deletes.
 */
function evaluatePatch(
  rules: readonly PermissionRule[],
  place: Place,
  input: unknown,
): Permission {
  const parsedInput = applyPatchInput.safeParse(input);
  const parsed = parsedInput.success
    ? parsePatch(parsedInput.data.patch)
    : null;
  // The tool itself refuses a patch it can't read.
  if (parsed === null || !parsed.ok) {
    return { effect: "allow" };
  }
  return allOf([
    ...parsed.value.flatMap(fileToolsOf).map(([tool, file]) => {
      const ownRules = rules.filter((rule) => rule.tool === tool);
      return evaluateFile(ownRules, place, tool, file);
    }),
    ...parsed.value
      .filter(({ kind }) => kind !== "add")
      .map((operation) =>
        evaluateReading(rules, place, operation.path, { isChange: true }),
      ),
  ]);
}

/** For one call that needs all of these. */
function allOf(permissions: readonly Permission[]): Permission {
  const asks: Extract<Permission, { effect: "ask" }>[] = [];
  for (const permission of permissions) {
    if (permission.effect === "deny") {
      return permission;
    }
    if (permission.effect === "ask") {
      asks.push(permission);
    }
  }
  const secrets = permissions.flatMap((permission) =>
    permission.effect === "deny" ? [] : (permission.secrets ?? []),
  );
  const mayShow = secrets.length === 0 ? {} : { secrets };
  const [first] = asks;
  if (first === undefined) {
    return { effect: "allow", ...mayShow };
  }
  return {
    effect: "ask",
    tool: first.tool,
    ...mayShow,
    subject: [...new Set(asks.map(({ subject }) => subject))].join(", "),
    // A remembered answer is a rule for one tool: the first one's.
    questions: asks.flatMap(({ tool, questions }) =>
      questions.map((question) =>
        tool === first.tool ? question : { ...question, canRemember: false },
      ),
    ),
  };
}

function fileToolsOf(operation: PatchOperation): [GuardedTool, string][] {
  switch (operation.kind) {
    case "add":
      return [["write_file", operation.path]];
    case "delete":
      return [["delete_file", operation.path]];
    case "update":
      return operation.moveTo === null
        ? [["edit_file", operation.path]]
        : [
            ["delete_file", operation.path],
            ["write_file", operation.moveTo],
          ];
  }
}

function evaluateScript(
  rules: readonly PermissionRule[],
  place: Place,
  script: string,
  sandboxed: boolean,
): Permission {
  const commands = assessScript(script, place, { sandboxed });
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
  const outside =
    sandboxed &&
    runsOutside(commands) &&
    // Out there, nothing keeps it from the user's keys.
    assessScript(script, place, { sandboxed: false })?.some(
      ({ secret }) => secret !== null,
    ) === false;
  return combine(
    "bash",
    script,
    commands.map((command) => {
      const risk = riskOfCommand(rules, command, sandboxed);
      return {
        text: command.text,
        risk:
          outside && risk?.effect === "ask" && command.risk?.needsOutside
            ? { ...risk, reason: `${risk.reason}, ${OUTSIDE}` }
            : risk,
        canRemember: command.isExact,
      };
    }),
    outside,
  );
}

/**
 * Whether a script runs outside the sandbox once it may run: some of it
 * can't be done inside, such as a push with the user's SSH key. Only if all
 * of it is that or only reads, so that nothing else gets out with it.
 */
function runsOutside(commands: readonly AssessedCommand[]): boolean {
  return (
    commands.some(({ risk }) => risk?.needsOutside) &&
    commands.every(
      ({ risk, readsOnly }) =>
        risk?.needsOutside === true || (risk === null && readsOnly),
    )
  );
}

function riskOfCommand(
  rules: readonly PermissionRule[],
  {
    text,
    startsToo,
    risk,
    secret,
    isExact,
    readsOnly,
    unsure,
  }: AssessedCommand,
  sandboxed: boolean,
): Risk | null {
  if (risk?.effect === "deny") {
    return risk;
  }
  const doubt = sandboxed ? null : unsure;
  const rule = rules.findLast(({ effect, match }) =>
    effect === "allow"
      ? match === "*" ||
        (isExact && doubt === null && matchesCommand(match, text))
      : [text, ...startsToo].some((each) => matchesCommand(match, each)),
  );
  if (rule?.effect === "allow" || rule?.effect === "deny") {
    return riskOfRule(rule.effect);
  }
  const own = rule === undefined ? risk : riskOfRule(rule.effect);
  if (own !== null) {
    return secret === null
      ? own
      : { ...secret, ...own, reason: `${own.reason}, and ${secret.reason}` };
  }
  if (secret !== null || sandboxed) {
    return secret;
  }
  if (!readsOnly) {
    return { effect: "ask", reason: NO_SANDBOX };
  }
  return doubt === null ? null : { effect: "ask", reason: UNSURE[doubt] };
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
  outside = false,
): Permission {
  const questions = new Map<string, PermissionQuestion>();
  for (const { text, risk, canRemember } of parts) {
    if (risk?.effect === "deny") {
      return { effect: "deny", text, reason: risk.reason };
    }
    if (risk !== null) {
      // The same command can run in two places, where it does something else.
      const same = questions.get(text);
      const needsAnswer = risk.needsAnswer ?? same?.needsAnswer;
      questions.set(text, {
        text,
        reason:
          same === undefined || same.reason.includes(risk.reason)
            ? (same?.reason ?? risk.reason)
            : `${same.reason}, and ${risk.reason}`,
        canRemember:
          canRemember &&
          same?.canRemember !== false &&
          // Each time, or later changes would go unnoticed.
          needsAnswer !== "definition_file",
        ...(needsAnswer === undefined ? {} : { needsAnswer }),
      });
    }
  }
  const where: { outside?: true } = outside ? { outside: true } : {};
  return questions.size === 0
    ? { effect: "allow", ...where }
    : {
        effect: "ask",
        tool,
        subject,
        questions: [...questions.values()],
        ...where,
      };
}
