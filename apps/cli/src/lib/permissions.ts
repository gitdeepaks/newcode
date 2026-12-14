import { realpathSync } from "node:fs";
import { guardedTools, type PermissionRule } from "newcode-ai";
import { toast } from "../components/toast";
import { configService } from "./config";
import { workspaceRoot } from "./workspace-root";

const workspace = realpathSync(workspaceRoot);

/** For rules that can't be read: one of them may have said no. */
const ASK_ABOUT_ALL: readonly PermissionRule[] = guardedTools.map((tool) => ({
  effect: "ask",
  tool,
  match: "*",
}));

/** What was allowed for a Session. It ends with the CLI. */
const sessionRules = new Map<string, readonly PermissionRule[]>();

/** What couldn't be saved holds until the CLI is closed. */
let unsavedProjectRules: readonly PermissionRule[] | null = null;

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
      return (
        unsavedProjectRules ?? configService.getPermissions(workspace).project
      );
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
  setRules(scope, sessionId, [
    ...rulesFor(scope, sessionId).filter(
      (rule) => !added.some((other) => isSame(rule, other)),
    ),
    ...added,
  ]);
}

export function removeRule(
  scope: PermissionScope,
  sessionId: string | null,
  removed: PermissionRule,
) {
  setRules(
    scope,
    sessionId,
    rulesFor(scope, sessionId).filter((rule) => !isSame(rule, removed)),
  );
}

function setRules(
  scope: PermissionScope,
  sessionId: string | null,
  rules: readonly PermissionRule[],
) {
  if (scope === "session") {
    if (sessionId !== null) {
      sessionRules.set(sessionId, rules);
    }
    return;
  }
  try {
    configService.setProjectPermissions(workspace, rules);
    unsavedProjectRules = null;
  } catch {
    unsavedProjectRules = rules;
    toast.warning("Your answer could not be saved", {
      description:
        "It holds until you close newcode. Check that its config.json is valid and writable.",
      duration: 9000,
    });
  }
}

function isSame(one: PermissionRule, other: PermissionRule): boolean {
  return (
    one.effect === other.effect &&
    one.tool === other.tool &&
    one.match === other.match
  );
}
