import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { definitionPlaces } from "../definitions/definition-places";
import { plainLine } from "../definitions/plain-line";
import { pushPrograms } from "../git/push-programs";
import {
  type ProgramSetting,
  repositoryPrograms,
} from "../git/repository-programs";
import { commandOfGitTool } from "../tools/git-tools";
import { bashInput, gitPushInput } from "../tools/specs";
import type { Place } from "./command-risk";
import {
  evaluatePermission,
  type Permission,
  type PermissionQuestion,
  readsWithGit,
} from "./evaluate";
import { createGitSecrets } from "./git-secrets";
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
  askedBy: string | null;
};

export type PermissionAnswer =
  | { allow: "once" | "session" | "project" }
  /** What to do instead, in the user's words. */
  | { allow: "no"; feedback: string | null };

/** Why a tool call did not run. Its message is for the model. */
export class PermissionDeniedError extends Error {
  constructor(
    message: string,
    /** The same for the user, who may have said no themselves. */
    readonly forUser: string,
  ) {
    super(message);
  }
}

export type Allowed = {
  outsideSandbox: boolean;
  /** Absolute paths, as they were named and as they really are. */
  secrets?: readonly string[];
  /**
   * The programs of the project's that the user knows git may start for this
   * call of a git tool, by their digests: it looks again right before it starts
   * git. Null when they can't be known, and the user said yes all the same.
   */
  programs?: readonly string[] | null;
};

/**
 * Decides whether a tool call may run, asking the user where the rules and
 * newcode's own list say to.
 */
export type Permissions = {
  /**
   * Throws `PermissionDeniedError` if the call must not run. Says whether it
   * runs outside the sandbox, and which files it may show though they hold
   * secrets: both only after a yes or a rule of the user's.
   */
  check(
    tool: string,
    input: unknown,
    askedBy?: string | null,
  ): Promise<Allowed>;
  /**
   * Which files a search leaves out, by their absolute paths, under the rules
   * as they are now.
   */
  searchFilter(): (file: string) => boolean;
};

const YOLO_STAYS_INSIDE =
  "Not run. newcode was started with --yolo, which never lets a command out of the sandbox. Run it without `outsideSandbox`, or tell the user what to run themselves and why.";

const YOLO_KEEPS_PROGRAMS =
  "Not run. This project's own git settings name a program that the commit or push would start outside the sandbox, or they can't be read, and newcode was started with --yolo, so nobody can be asked. Don't try it another way: tell the user, who can do it themselves or start newcode without --yolo.";

function yoloKeeps(tool: GuardedTool, question: PermissionQuestion): string {
  const { text, reason, needsAnswer } = question;
  if (needsAnswer === "definition_file") {
    return `Not run. newcode was started with --yolo, so nobody can be asked: \`${text}\` ${reason}. Only the user decides about their slash commands and agents. Don't try to change it another way: write the text to another file, or tell the user what to change.`;
  }
  const narrower =
    tool === "bash"
      ? " A command that leaves those files out runs, such as `git diff -- . ':(exclude).env'`."
      : "";
  return `Not run. newcode was started with --yolo, so nobody can be asked: \`${text}\` ${reason}. Don't try to read it another way: go on without it, and tell the user if it is needed.${narrower}`;
}

export function createPermissions({
  workspaceRoot,
  rules,
  ask,
  remember = () => {},
  trustedPrograms = () => [],
  trustPrograms = () => {},
  neverAsks = false,
  ownDirs = [],
  userDir = null,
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
   * The programs in the project's git settings that the user said yes to. From
   * the user's own config, never from a file in the Workspace.
   */
  trustedPrograms?: () => readonly Pick<ProgramSetting, "digest">[];
  /** Keeps such a yes, for exactly these. */
  trustPrograms?: (
    scope: "session" | "project",
    programs: readonly ProgramSetting[],
  ) => void;
  /**
   * Runs what it would ask about. What it refuses stays refused, and so does
   * a file that may hold secrets, unless a rule of the user's allows it. So
   * does a commit or push that would start a new program of the project's outside the
   * sandbox.
   */
  neverAsks?: boolean;
  /** Where newcode keeps its settings and snapshots. */
  ownDirs?: readonly string[];
  /** The user's `~/.config/newcode`, whose slash commands and agents are asked about. */
  userDir?: string | null;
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

  const findGitSecrets = createGitSecrets();
  /** Judges a call again once git was asked about the folders it is about. */
  async function withGitSecrets(
    evaluate: (secretsInGit: NonNullable<Place["secretsInGit"]>) => Permission,
  ): Promise<Permission> {
    const known = new Map<string, string[] | null>();
    const wanted = new Set<string>();
    const permission = evaluate((folder) => {
      wanted.add(folder);
      return [];
    });
    if (wanted.size === 0) {
      return permission;
    }
    // One by one: they are mostly of one repository.
    for (const folder of wanted) {
      known.set(folder, await findGitSecrets(folder));
    }
    return evaluate((folder) => known.get(folder) ?? null);
  }

  /**
   * The programs that git would start for this call because the project's own
   * settings say so. Null if that can't be found out. With a sandbox, only the
   * git tools' commits and pushes leave it.
   */
  async function findPrograms(
    tool: string,
    input: unknown,
    env: Place["env"],
  ): Promise<ProgramSetting[] | null> {
    const isCommit =
      tool === "git_commit" && commandOfGitTool(tool, input) !== null;
    const push = tool === "git_push" ? gitPushInput.safeParse(input) : null;
    const isReading =
      !sandboxed && readsWithGit(rules(), { ...place, env }, tool, input);
    try {
      if (push?.success) {
        return await pushPrograms(place.root, push.data.remote);
      }
      if (!isCommit && !isReading) {
        return [];
      }
      return await repositoryPrograms(
        place.root,
        isCommit ? "committing" : "reading",
        { withSubmodules: !sandboxed },
      );
    } catch {
      return null;
    }
  }

  return {
    searchFilter: () => createSearchFilter(rules(), place, { neverAsks }),
    async check(tool, input, askedBy = null) {
      const env = shellEnv(getPassEnv());
      // Again for each call: the one before may have made the folder.
      const places = definitionPlaces({ root: place.root, userDir });
      const permission = await withGitSecrets((secretsInGit) =>
        evaluatePermission(
          rules(),
          {
            ...place,
            env,
            secretsInGit,
            definitionPlaces: places,
          },
          tool,
          input,
          { sandboxed },
        ),
      );
      if (permission.effect === "deny") {
        throw new PermissionDeniedError(
          `Not run. newcode refused \`${permission.text}\`: ${permission.reason}.\nDon't try to do the same another way. If it is needed, tell the user what to run themselves and why.`,
          `newcode refused \`${permission.text}\`: ${permission.reason}`,
        );
      }
      const leaving = sandboxed ? askedToLeave(tool, input) : null;
      if (leaving !== null && neverAsks) {
        throw new PermissionDeniedError(
          YOLO_STAYS_INSIDE,
          "With --yolo, no command leaves the sandbox",
        );
      }
      const mayShow =
        permission.secrets === undefined ? {} : { secrets: permission.secrets };
      const allPrograms = await findPrograms(tool, input, env);
      const trusted = new Set(trustedPrograms().map(({ digest }) => digest));
      const programs =
        allPrograms?.filter(({ digest }) => !trusted.has(digest)) ?? null;
      const known =
        tool === "git_commit" || tool === "git_push"
          ? { programs: allPrograms?.map(({ digest }) => digest) ?? null }
          : {};
      const request = withPrograms(
        toAsk(permission, leaving),
        programs,
        commandOf(tool, input),
        { sandboxed },
      );
      if (neverAsks) {
        const kept = request?.questions.find((each) => each.needsAnswer);
        if (request !== null && kept !== undefined) {
          throw new PermissionDeniedError(
            yoloKeeps(request.tool, kept),
            `With --yolo nobody is asked, and \`${kept.text}\` ${kept.reason}`,
          );
        }
        if (sandboxed && programs?.length !== 0) {
          throw new PermissionDeniedError(
            YOLO_KEEPS_PROGRAMS,
            "With --yolo nobody is asked, and this may start a program that the project's git settings name",
          );
        }
        // `--yolo` means "don't ask", not "don't protect": nothing leaves the
        // sandbox, also not by a rule.
        return { outsideSandbox: false, ...mayShow, ...known };
      }
      if (request === null) {
        return {
          outsideSandbox:
            permission.effect === "allow" && permission.outside === true,
          ...mayShow,
          ...known,
        };
      }
      const answer = await ask({ ...request, askedBy });
      if (answer.allow === "no") {
        throw new PermissionDeniedError(
          answer.feedback === null
            ? "Not run. The user said no.\nDon't try to do the same another way: go on without it, or ask the user how to proceed."
            : `Not run. The user said no. Do this instead: ${answer.feedback}`,
          `You said no to \`${request.subject}\`${answer.feedback === null ? "" : `: ${answer.feedback}`}`,
        );
      }
      if (answer.allow !== "once" && permission.effect === "ask") {
        remember(
          answer.allow,
          permission.questions.map(({ text }) =>
            allowExactly(permission.tool, text),
          ),
        );
      }
      if (answer.allow !== "once" && programs !== null && programs.length > 0) {
        trustPrograms(answer.allow, programs);
      }
      return {
        outsideSandbox: leaving !== null || permission.outside === true,
        ...mayShow,
        ...known,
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

/** The request with a question for each program, or one if they aren't known. */
function withPrograms(
  request: Omit<PermissionRequest, "askedBy"> | null,
  programs: readonly ProgramSetting[] | null,
  subject: string,
  { sandboxed }: { sandboxed: boolean },
): Omit<PermissionRequest, "askedBy"> | null {
  if (programs?.length === 0) {
    return request;
  }
  const where = sandboxed ? ", outside newcode's sandbox" : "";
  const added: PermissionQuestion[] = programs?.map((setting) => {
    const { name, program, folder } = setting;
    const shown = plainLine(program);
    const place = folder === "" ? "" : ` in ${nameOf(folder)}`;
    const hidden =
      shown === program ? "" : ", and has characters that can't be shown";
    return {
      text: shown,
      reason: `is started by git here${where}: this project's own settings say so (${nameOf(name)}${place})${hidden}`,
      canRemember: true,
    };
  }) ?? [
    {
      text: plainLine(subject),
      reason: `may start other programs${where}: this project's git settings can't be read`,
      canRemember: false,
    },
  ];
  return {
    tool: "bash",
    subject,
    questions: [...(request?.questions ?? []), ...added],
    canRemember:
      (request?.canRemember ?? true) &&
      added.every(({ canRemember }) => canRemember),
  };
}

/** In quotes where it could be read as newcode's own words. */
function nameOf(name: string): string {
  return /^[\w./-]+$/.test(name) ? name : JSON.stringify(plainLine(name));
}

/** The script of a call to `bash`, or what a git tool stands for. */
function commandOf(tool: string, input: unknown): string {
  const parsed = bashInput.safeParse(input);
  return (
    commandOfGitTool(tool, input) ??
    (tool === "bash" && parsed.success ? parsed.data.command : tool)
  );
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
