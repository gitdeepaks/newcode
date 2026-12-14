import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import type { Place } from "./command-risk";
import { evaluatePermission, type PermissionQuestion } from "./evaluate";
import { allowExactly, type GuardedTool, type PermissionRule } from "./rule";
import { shellEnv } from "./shell-env";

export type PermissionRequest = {
  tool: GuardedTool;
  /** The whole script for `bash`, the path for a file. */
  subject: string;
  questions: readonly PermissionQuestion[];
  /** Whether "always" can be offered: every question can be remembered. */
  canRemember: boolean;
};

export type PermissionAnswer =
  | { allow: "once" | "session" | "project" }
  /** What to do instead, in the user's words. */
  | { allow: "no"; feedback: string | null };

/** Why a tool call did not run. Its message is for the model. */
export class PermissionDeniedError extends Error {}

/**
 * Decides whether a tool call may run, asking the user where the rules and
 * newcode's own list say to.
 */
export type Permissions = {
  /** Throws `PermissionDeniedError` if the call must not run. */
  check(tool: string, input: unknown): Promise<void>;
};

export function createPermissions({
  workspaceRoot,
  rules,
  ask,
  remember = () => {},
  neverAsks = false,
  ownDirs = [],
  getPassEnv = () => [],
}: {
  workspaceRoot: string;
  /** In order: the last that matches wins. Read again for every call. */
  rules: () => readonly PermissionRule[];
  ask: (request: PermissionRequest) => Promise<PermissionAnswer>;
  /** Keeps what the user always allows, for the Session or the project. */
  remember?: (
    scope: "session" | "project",
    rules: readonly PermissionRule[],
  ) => void;
  /** Runs what it would ask about. What it refuses stays refused. */
  neverAsks?: boolean;
  /** Where newcode keeps its settings and snapshots. */
  ownDirs?: readonly string[];
  /** Variables that `bash` may see besides the usual ones, by name. */
  getPassEnv?: () => readonly string[];
}): Permissions {
  const place: Omit<Place, "env"> = {
    root: realpathSync(workspaceRoot),
    home: homedir(),
    ownDirs,
    tempDirs: ["/tmp", tmpdir()].flatMap((folder) => {
      try {
        return [realpathSync(folder)];
      } catch {
        return [];
      }
    }),
  };

  return {
    async check(tool, input) {
      const permission = evaluatePermission(
        rules(),
        { ...place, env: shellEnv(getPassEnv()) },
        tool,
        input,
      );
      if (permission.effect === "allow") {
        return;
      }
      if (permission.effect === "deny") {
        throw new PermissionDeniedError(
          `Not run. newcode refused \`${permission.text}\`: ${permission.reason}.\nDon't try to do the same another way. If it is needed, tell the user what to run themselves and why.`,
        );
      }
      if (neverAsks) {
        return;
      }
      const { tool: guarded, subject, questions } = permission;
      const answer = await ask({
        tool: guarded,
        subject,
        questions,
        canRemember: questions.every(({ canRemember }) => canRemember),
      });
      if (answer.allow === "no") {
        throw new PermissionDeniedError(
          answer.feedback === null
            ? "Not run. The user said no.\nDon't try to do the same another way: go on without it, or ask the user how to proceed."
            : `Not run. The user said no. Do this instead: ${answer.feedback}`,
        );
      }
      if (answer.allow !== "once") {
        remember(
          answer.allow,
          questions.map(({ text }) => allowExactly(guarded, text)),
        );
      }
    },
  };
}
