import { realpathSync } from "node:fs";
import { guardedTools, type PermissionRule } from "newcode-ai";
import { toast } from "../components/toast";
import { configService } from "./config";
import { workspaceRoot } from "./workspace-root";

export const workspace = realpathSync(workspaceRoot);

/** For rules that can't be read: one of them may have said no. */
const ASK_ABOUT_ALL: readonly PermissionRule[] = guardedTools.map((tool) => ({
  effect: "ask",
  tool,
  match: "*",
}));

/** What was allowed for a Session. It ends with the CLI. */
const sessionRules = new Map<string, readonly PermissionRule[]>();

/**
 * What couldn't be saved holds until the CLI is closed. Kept apart from the
 * rules in the file, which the user may be correcting.
 */
let unsavedRules: readonly PermissionRule[] = [];
let unsavedRemovals: readonly PermissionRule[] = [];

export type PermissionScope = "session" | "project";

export function areRulesReadable(): boolean {
  return configService.getPermissions(workspace).isReadable;
}

export function rulesFor(
  scope: PermissionScope | "global",
  sessionId: string | null,
): readonly PermissionRule[] {
  switch (scope) {
    case "global":
      return configService.getPermissions(workspace).global;
    case "project":
      return [
        ...configService
          .getPermissions(workspace)
          .project.filter((rule) => !hasRule(unsavedRemovals, rule)),
        ...unsavedRules,
      ];
    case "session":
      return sessionId === null ? [] : (sessionRules.get(sessionId) ?? []);
  }
}

/** In order: the last one that matches a command wins. */
export function allRules(sessionId: string): PermissionRule[] {
  return [
    ...(areRulesReadable() ? rulesFor("global", sessionId) : ASK_ABOUT_ALL),
    ...rulesFor("project", sessionId),
    ...rulesFor("session", sessionId),
  ];
}

export function addRules(
  scope: PermissionScope,
  sessionId: string,
  added: readonly PermissionRule[],
) {
  const before = rulesFor(scope, sessionId);
  const rules = [...before.filter((rule) => !hasRule(added, rule)), ...added];
  if (scope === "session") {
    sessionRules.set(sessionId, rules);
  } else if (!saveProjectRules(rules)) {
    unsavedRules = [
      ...unsavedRules.filter((rule) => !hasRule(added, rule)),
      ...added,
    ];
  }
}

export function removeRule(
  scope: PermissionScope,
  sessionId: string | null,
  removed: PermissionRule,
) {
  const rules = rulesFor(scope, sessionId).filter(
    (rule) => !isSame(rule, removed),
  );
  if (scope === "session") {
    if (sessionId !== null) {
      sessionRules.set(sessionId, rules);
    }
  } else if (!saveProjectRules(rules)) {
    unsavedRules = unsavedRules.filter((rule) => !isSame(rule, removed));
    unsavedRemovals = [...unsavedRemovals, removed];
  }
}

function saveProjectRules(rules: readonly PermissionRule[]): boolean {
  const isSaved = saveAnswer(() =>
    configService.setProjectPermissions(workspace, rules),
  );
  if (isSaved) {
    unsavedRules = [];
    unsavedRemovals = [];
  }
  return isSaved;
}

/** Whether it could be saved. If not, the user is told. */
export function saveAnswer(save: () => void): boolean {
  try {
    save();
    return true;
  } catch {
    toast.warning("Your answer could not be saved", {
      description:
        "It holds until you close newcode. Check that its config.json is valid and writable.",
      duration: 9000,
    });
    return false;
  }
}

const hasRule = (rules: readonly PermissionRule[], rule: PermissionRule) =>
  rules.some((other) => isSame(rule, other));

function isSame(one: PermissionRule, other: PermissionRule): boolean {
  return (
    one.effect === other.effect &&
    one.tool === other.tool &&
    one.match === other.match
  );
}
