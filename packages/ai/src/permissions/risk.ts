import { lstatSync, readlinkSync, statSync } from "node:fs";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import {
  type DefinitionKind,
  type DefinitionPlace,
  isDefinitionFile,
} from "../definitions/definition-places";
import { plainLine } from "../definitions/plain-line";
import type { Args } from "./options";
import type { ShellWord } from "./read-shell";
import type { Environment, Script } from "./variables";

/**
 * What nobody but the user can decide: whether a secret is sent, and whether
 * the agent changes a slash command or an agent from a file (ADR-0020).
 */
export type NeedsAnswer = "secret" | "definition_file";

export type Risk = {
  effect: "ask" | "deny";
  reason: string;
  /**
   * What it does can't be done in the sandbox (ADR-0017), such as using the
   * user's SSH keys: after a yes it runs outside.
   */
  needsOutside?: true;
  /** Not done unless someone says yes, so refused under `--yolo`. */
  needsAnswer?: NeedsAnswer;
};

/** Where a script runs. */
export type Place = {
  /** The Workspace's real path. */
  root: string;
  home: string | null;
  /** Folders for temporary files, by their real paths. */
  tempDirs: readonly string[];
  /** newcode's own folders: who can write there can allow anything. */
  ownDirs: readonly string[];
  /** The variables its commands see. */
  env: Environment;
  /**
   * The files that may hold a secret and that git has, now or in its history,
   * for a folder in a repository. Null when that couldn't be found out.
   * Nothing is asked about them without it.
   */
  secretsInGit?: (folder: string) => readonly string[] | null;
  /** Where a write changes a slash command or an agent. */
  definitionPlaces?: readonly DefinitionPlace[];
};

/** What is known while one command is assessed. */
export type Context = Place &
  /**
   * The script's other commands, as far as they count for this one, and the
   * folders it may be in: more than one if a `cd` before it may fail.
   */
  Script & {
    /** Every folder the script is ever in, for what runs later. */
    everywhere: readonly string[];
    /** Its input, if the script says it. */
    input: ShellWord | null;
    depth: number;
    /** Whether the sandbox keeps commands from secret files. */
    sandboxed: boolean;
    /** What was found out on the way. */
    seen: {
      /** It prints a file that may hold a secret. */
      secret: Risk | null;
      /** The commands it starts in turn. */
      startsToo: string[];
      /** Its input says what it does, so its text doesn't. */
      isOpen: boolean;
      /** Where the script goes on: a path, or null if only bash knows. */
      goesTo: (string | null)[] | null;
    };
    assessWords: (words: Args, context: Context) => Risk | null;
    assessNested: (
      script: string,
      context: Context,
      /** Whether a `cd` in it moves the script around it too. */
      isInPlace?: boolean,
    ) => Risk | null;
  };

export type Assess = (args: Args, context: Context) => Risk | null;

export const ask = (reason: string): Risk => ({ effect: "ask", reason });
export const deny = (reason: string): Risk => ({ effect: "deny", reason });
export const askOutside = (reason: string): Risk => ({
  effect: "ask",
  reason,
  needsOutside: true,
});

export const UNKNOWN = "runs a command that is only known once it runs";

/** The more serious risk; the first of two that are equal. */
export function worst(risks: readonly (Risk | null)[]): Risk | null {
  return (
    risks.find((risk) => risk?.effect === "deny") ??
    risks.find((risk) => risk !== null) ??
    null
  );
}

// Paths -----------------------------------------------------------------------

export const contains = (folder: string, file: string) =>
  file === folder || file.startsWith(folder === "/" ? "/" : folder + path.sep);

export function isFolder(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}

/** As the system does: `..` in a folder that is a link leaves its target. */
function walk(from: string, text: string): string {
  let at = text.startsWith("/") ? "/" : from;
  for (const part of text.split("/")) {
    if (part === "..") {
      at = path.dirname(followLinks(at));
    } else if (part !== "" && part !== ".") {
      at = path.join(at, part);
    }
  }
  return at;
}

/** The paths a word may name: one for each folder the script may be in. */
export function pathsOf(word: ShellWord, context: Context): string[] {
  const { home, folders } = context;
  const { text, raw, isFixed } = word;
  if (isFixed && text.startsWith("~") && /^["'\\]/.test(raw)) {
    // In quotes, it is a name like any other.
    return folders.map((folder) => walk(folder, `./${text}`));
  }
  const [, rest] = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)(.*)$/s.exec(text) ?? [];
  if (rest !== undefined) {
    return home === null || rest.includes("$") ? [] : [walk(home, `.${rest}`)];
  }
  if (!isFixed) {
    return [];
  }
  const [, user, below = ""] = /^~([^/]+)(.*)$/s.exec(text) ?? [];
  if (user === "+") {
    return folders.map((folder) => walk(folder, `.${below}`));
  }
  if (user !== undefined && home !== null) {
    // `~ada` is ada's home. Others have theirs next to this one.
    return [walk(path.join(path.dirname(home), user), `.${below}`)];
  }
  return folders.map((folder) => walk(folder, text));
}

/** Where a write to a path ends up, also through a link to nothing yet. */
function followLinks(file: string, depth = 0): string {
  const real = realPathOf(file);
  try {
    if (depth < 40 && lstatSync(real).isSymbolicLink()) {
      const target = path.resolve(path.dirname(real), readlinkSync(real));
      return followLinks(target, depth + 1);
    }
  } catch {
    // There is nothing at that path, so no link either.
  }
  return real;
}

/** A write by a command that neither the project nor `/undo` covers. */
export function assessWrite(target: ShellWord, context: Context): Risk | null {
  const paths = pathsOf(target, context);
  // However `..$a/b` is filled in, it mostly leads up.
  const shortest = target.text.replace(/\$(?:\w+|\{[^{}]*\})/g, "");
  if (paths.length === 0 && /^\.\.(?:\/|$)/.test(shortest)) {
    return assessWrite(
      { ...target, text: shortest, raw: shortest, isFixed: true },
      context,
    );
  }
  // Of `~/a/$b`, the folder is known.
  const [, folder] = /^(.*\/)[^/]*?[$`]/s.exec(target.text) ?? [];
  const known =
    paths.length > 0 || folder === undefined || /[$`]/.test(folder.slice(5))
      ? paths
      : pathsOf(
          { ...target, text: folder, raw: folder, isFixed: true },
          context,
        );
  return worst(
    known.map((file) => {
      if (/^\/dev\/(?:null|std\w+|tty|fd\/\d+)$/.test(file)) {
        return null;
      }
      return file.startsWith("/dev/")
        ? deny("writes to a device")
        : assessRealFile(followLinks(file), context);
    }),
  );
}

export function assessWrites(targets: Args, context: Context): Risk | null {
  return worst(targets.map((target) => assessWrite(target, context)));
}

type Folders = Pick<
  Place,
  "root" | "tempDirs" | "ownDirs" | "definitionPlaces"
>;

/** For a file that a tool will change, by its absolute path. */
export function assessChangedFile(file: string, place: Folders): Risk | null {
  return assessRealFile(realPathOf(file), place);
}

function assessRealFile(
  real: string,
  { root, tempDirs, ownDirs, definitionPlaces = [] }: Folders,
): Risk | null {
  for (const place of definitionPlaces) {
    const risk = assessDefinitionFile(real, place, root);
    if (risk !== null) {
      return risk;
    }
  }
  if (ownDirs.some((folder) => contains(realPathOf(folder), real))) {
    return askOutside("changes newcode's own settings, such as what it may do");
  }
  if (contains(root, real)) {
    // A whole folder can be put in its place, with those settings in it.
    if (ownDirs.some((folder) => contains(real, realPathOf(folder)))) {
      return ask("can change newcode's own settings, such as what it may do");
    }
    return path.relative(root, real).split(path.sep).includes(".git")
      ? askOutside("changes git's own files, which can run commands")
      : null;
  }
  return tempDirs.some((folder) => contains(folder, real))
    ? null
    : askOutside("changes a file outside the project");
}

const DEFINITIONS: Record<DefinitionKind, { one: string; many: string }> = {
  commands: { one: "a slash command", many: "slash commands" },
  agents: { one: "an agent", many: "agents" },
};

/**
 * A write to a Command File or an Agent File, or to a folder that can bring
 * one along. The agent would change what the user starts by its name, or its
 * own limits.
 */
function assessDefinitionFile(
  real: string,
  { kind, isUsers, folder, linked }: DefinitionPlace,
  root: string,
): Risk | null {
  // The system may take `.Newcode` for `.newcode`.
  const same = (one: string, other: string) =>
    one.toLowerCase() === other.toLowerCase();
  const shown = (file: string) =>
    plainLine(contains(root, file) ? path.relative(root, file) || "." : file);

  const isFile =
    linked.some((file) => same(file, real)) ||
    (same(path.dirname(real), folder) && isDefinitionFile(path.basename(real)));
  if (isFile || same(real, folder)) {
    return {
      effect: "ask",
      reason: isFile
        ? `changes ${shown(real)}, ${DEFINITIONS[kind].one} of ${isUsers ? "yours" : "this project"}`
        : `can change the ${DEFINITIONS[kind].many} in ${shown(folder)}`,
      needsAnswer: "definition_file",
      // The sandbox keeps the user's own closed: nothing else asks about them.
      ...(isUsers || !contains(root, real) ? { needsOutside: true } : {}),
    };
  }
  if (!contains(real.toLowerCase(), folder.toLowerCase())) {
    return null;
  }
  const reason = `can change the ${DEFINITIONS[kind].many} in ${shown(folder)}`;
  // What unpacks into the whole project mostly has nothing to do with them.
  return real !== root
    ? { effect: "ask", reason, needsAnswer: "definition_file" }
    : isFolder(folder)
      ? ask(reason)
      : null;
}
