import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isInside, writeTargets } from "../checkpoints/tool-files";
import type { AgentLimits } from "../definitions/agent-definition";
import { plainLine } from "../definitions/plain-line";
import { evaluatePermission } from "./evaluate";
import { PermissionDeniedError, type Permissions } from "./permissions";
import { BY_RULE, type PermissionRule } from "./rule";
import { shellEnv } from "./shell-env";

const EDIT_TOOLS = ["write_file", "edit_file", "delete_file"] as const;

/**
 * The user's permissions, for an agent whose file limits what it may change
 * and run (ADR-0020). The limits are judged first and by themselves, so the
 * stricter answer counts and what they refuse is never put to the user. They
 * never join the user's rules: there, the last that matches wins, and a file
 * could undo a `deny`.
 */
export function withLimits(
  permissions: Permissions,
  limits: AgentLimits,
  workspaceRoot: string,
): Permissions {
  const { edit, bash } = limits;
  if (edit === undefined && bash === undefined) {
    return permissions;
  }
  const root = realpathSync(workspaceRoot);
  const rules: PermissionRule[] = [
    ...(edit === undefined
      ? []
      : EDIT_TOOLS.flatMap((tool) => onlyThese(tool, edit))),
    ...(bash === undefined ? [] : onlyThese("bash", bash)),
  ];
  const paths = edit?.map((match) => new Bun.Glob(match));

  /** What the limits refuse: a command or a path. */
  function refusedBy(tool: string, input: unknown): string | null {
    const permission = evaluatePermission(
      rules,
      { root, home: homedir(), ownDirs: [], tempDirs: [], env: shellEnv([]) },
      tool,
      input,
    );
    // What newcode itself refuses, the user's permissions refuse too.
    if (permission.effect === "deny" && permission.reason === BY_RULE) {
      return permission.text;
    }
    if (paths === undefined) {
      return null;
    }
    // The name fits; so must the file that it leads to, in the project.
    const outOfBounds = writeTargets(root, tool, input)?.find(
      (file) => !isInside(file) || !paths.some((glob) => glob.match(file)),
    );
    return outOfBounds ?? null;
  }

  return {
    searchFilter: permissions.searchFilter,
    async check(tool, input, askedBy) {
      const refused = refusedBy(tool, input);
      if (refused !== null) {
        const isEdit = (EDIT_TOOLS as readonly string[]).includes(tool);
        const may =
          isEdit || tool === "multi_edit" || tool === "apply_patch"
            ? describe("change", "files", edit ?? [])
            : describe("run", "commands", bash ?? []);
        throw new PermissionDeniedError(
          `Not run. This agent's file lets it ${may}, and \`${refused}\` isn't one.\nDon't try to do the same another way: go on without it, or tell the user what is needed and why.`,
          plainLine(
            `The agent's file lets it ${may}, and \`${refused}\` isn't one`,
          ),
        );
      }
      return permissions.check(tool, input, askedBy);
    },
  };
}

/** The last rule that matches wins, so a limit is a no with exceptions. */
function onlyThese(
  tool: PermissionRule["tool"],
  matches: readonly string[],
): PermissionRule[] {
  return [
    { effect: "deny", tool, match: "*" },
    ...matches.map((match) => ({ effect: "allow" as const, tool, match })),
  ];
}

function describe(
  verb: string,
  things: string,
  matches: readonly string[],
): string {
  return matches.length === 0
    ? `${verb} no ${things}`
    : `${verb} only ${things} that match ${matches.map((match) => `\`${match}\``).join(", ")}`;
}
