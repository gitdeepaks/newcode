import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import type { SubagentName } from "../subagents/registry";
import { bashInput } from "../tools/specs";
import type { Place } from "./command-risk";
import {
  evaluatePermission,
  type Permission,
  type PermissionQuestion,
} from "./evaluate";
import { createSearchFilter } from "./reading";
import { allowExactly, type GuardedTool, type PermissionRule } from "./rule";
import { shellEnv } from "./shell-env";

export type PermissionRequest = {
  tool: GuardedTool;
  /** The whole script for `bash`, the path for a file. */
  subject: string;
  questions: readonly PermissionQuestion[];
  /** Whether "always" can be offered: every question can be remembered. */
  canRemember: boolean;
  /** The subagent that wants to; null for the main agent. */
  askedBy: SubagentName | null;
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
  /**
   * Throws `PermissionDeniedError` if the call must not run. Says whether it
   * runs outside the sandbox: only after a yes or a rule of the user's.
   */
  check(
    tool: string,
    input: unknown,
    askedBy?: SubagentName | null,
  ): Promise<{ outsideSandbox: boolean }>;
  /**
   * Which files a search leaves out, by their absolute paths, under the rules
   * as they are now.
   */
  searchFilter(): (file: string) => boolean;
};

const YOLO_STAYS_INSIDE =
  "Not run. newcode was started with --yolo, which never lets a command out of the sandbox. Run it without `outsideSandbox`, or tell the user what to run themselves and why.";

function yoloKeeps(file: string): string {
  return `Not run. ${file} may hold secrets, and newcode was started with --yolo, so nobody can be asked whether to send it. Don't try to read it another way: go on without it, and tell the user if it is needed.`;
}

export function createPermissions({
  workspaceRoot,
  rules,
  ask,
  remember = () => {},
  neverAsks = false,
  ownDirs = [],
  getPassEnv = () => [],
  sandboxed,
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
  /**
   * Runs what it would ask about. What it refuses stays refused, and so does
   * a file that may hold secrets, unless a rule of the user's allows it.
   */
  neverAsks?: boolean;
  /** Where newcode keeps its settings and snapshots. */
  ownDirs?: readonly string[];
  /** Variables that `bash` may see besides the usual ones, by name. */
  getPassEnv?: () => readonly string[];
  /** Whether commands run in the sandbox. Without one, more is asked. */
  sandboxed: boolean;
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
    searchFilter: () => createSearchFilter(rules(), place, { neverAsks }),
    async check(tool, input, askedBy = null) {
      const permission = evaluatePermission(
        rules(),
        { ...place, env: shellEnv(getPassEnv()) },
        tool,
        input,
        { sandboxed },
      );
      if (permission.effect === "deny") {
        throw new PermissionDeniedError(
          `Not run. newcode refused \`${permission.text}\`: ${permission.reason}.\nDon't try to do the same another way. If it is needed, tell the user what to run themselves and why.`,
        );
      }
      const leaving = sandboxed ? askedToLeave(tool, input) : null;
      if (leaving !== null && neverAsks) {
        throw new PermissionDeniedError(YOLO_STAYS_INSIDE);
      }
      const request = toAsk(permission, leaving);
      if (neverAsks) {
        const secret = request?.questions.find((each) => each.needsAnswer);
        if (secret !== undefined) {
          throw new PermissionDeniedError(yoloKeeps(secret.text));
        }
        // `--yolo` means "don't ask", not "don't protect": nothing leaves the
        // sandbox, also not by a rule.
        return { outsideSandbox: false };
      }
      if (request === null) {
        return {
          outsideSandbox:
            permission.effect === "allow" && permission.outside === true,
        };
      }
      const { questions } = request;
      const answer = await ask({ ...request, askedBy });
      if (answer.allow === "no") {
        throw new PermissionDeniedError(
          answer.feedback === null
            ? "Not run. The user said no.\nDon't try to do the same another way: go on without it, or ask the user how to proceed."
            : `Not run. The user said no. Do this instead: ${answer.feedback}`,
        );
      }
      if (answer.allow !== "once" && permission.effect === "ask") {
        remember(
          answer.allow,
          questions.map(({ text }) => allowExactly(permission.tool, text)),
        );
      }
      return {
        outsideSandbox: leaving !== null || permission.outside === true,
      };
    },
  };
}

/** What to ask the user, if anything. */
function toAsk(
  permission: Exclude<Permission, { effect: "deny" }>,
  leaving: { command: string; why: string } | null,
): Omit<PermissionRequest, "askedBy"> | null {
  const asked = permission.effect === "ask" ? permission.questions : [];
  if (leaving !== null) {
    const questions = [
      ...asked,
      {
        text: leaving.command,
        reason: `asks to run outside newcode's sandbox: ${leaving.why}`,
        canRemember: false,
      },
    ];
    return {
      tool: "bash",
      subject: leaving.command,
      questions,
      canRemember: false,
    };
  }
  return permission.effect === "ask"
    ? {
        tool: permission.tool,
        subject: permission.subject,
        questions: asked,
        canRemember: asked.every(({ canRemember }) => canRemember),
      }
    : null;
}

/** The model's request to run a command outside the sandbox, and why. */
function askedToLeave(
  tool: string,
  input: unknown,
): { command: string; why: string } | null {
  if (tool !== "bash") {
    return null;
  }
  const parsed = bashInput.safeParse(input);
  return parsed.success && parsed.data.outsideSandbox !== undefined
    ? { command: parsed.data.command, why: parsed.data.outsideSandbox }
    : null;
}
