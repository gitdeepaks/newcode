import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { DefinitionPlace } from "../definitions/definition-places";
import {
  ENV_FILE,
  ENV_TEMPLATE,
  HOME_SECRETS,
  KEY_FILE,
  PACKAGE_FOLDER,
  type SecretPlaces,
} from "./hidden-files";

/** Where git keeps what can make it run a command: hooks and settings. */
export type GitFolders = {
  /** `.git` in the Workspace, a folder or a file. */
  dotGit: string;
  /** The folders with `hooks` and `config`: two in a worktree. */
  dirs: string[];
};

/** Read from the files, so that git's variables can't point elsewhere. */
export function gitFolders(root: string): GitFolders {
  const dotGit = path.join(root, ".git");
  try {
    if (statSync(dotGit).isDirectory()) {
      return { dotGit, dirs: [dotGit] };
    }
    const named = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, "utf8"));
    if (named?.[1] === undefined) {
      return { dotGit, dirs: [] };
    }
    const gitDir = realpathSync(path.resolve(root, named[1]));
    let common = gitDir;
    try {
      const line = readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
      common = realpathSync(path.resolve(gitDir, line));
    } catch {
      // Not a worktree: everything is in one folder.
    }
    return { dotGit, dirs: [...new Set([gitDir, common])] };
  } catch {
    // No repository yet: `git init` would make one here.
    return { dotGit, dirs: [dotGit] };
  }
}

/** A string in the profile's language. */
const quote = (text: string) =>
  `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const subpaths = (paths: readonly string[]) =>
  paths.map((each) => `(subpath ${quote(each)})`).join(" ");
const literals = (paths: readonly string[]) =>
  paths.map((each) => `(literal ${quote(each)})`).join(" ");

/** `.env` files, but not their templates. */
const SECRET_ENV = `(require-all (regex #"${ENV_FILE}") (require-not (regex #"${ENV_TEMPLATE}")))`;

/** Programs that start or steer other apps, outside the sandbox. */
const APP_PROGRAMS = [
  "/usr/bin/osascript",
  "/usr/bin/open",
  "/usr/bin/automator",
  "/usr/bin/shortcuts",
];

/**
 * The profile for `sandbox-exec` (ADR-0017). Its rules are read in order, and
 * the last that matches wins. All paths are real ones: the rules see the path
 * a link points to.
 */
export function macosProfile({
  workspace,
  git,
  writable,
  ownDirs,
  definitions,
  secrets,
  home,
}: {
  workspace: string;
  git: GitFolders;
  writable: readonly string[];
  ownDirs: readonly string[];
  /** The user's slash commands and agents, where their links lead. */
  definitions: readonly DefinitionPlace[];
  /** Where the Workspace's secrets are, as far as names don't tell. */
  secrets: SecretPlaces;
  /** The home folder, as it is named and as its real path. */
  home: readonly string[];
}): string {
  const outsideGit = git.dirs.filter(
    (dir) => dir !== workspace && !dir.startsWith(workspace + path.sep),
  );
  const inHome = (names: readonly string[]) =>
    home.flatMap((folder) => names.map((name) => path.join(folder, name)));
  const homeFiles = inHome(HOME_SECRETS.files);
  const homeFolders = inHome(HOME_SECRETS.folders);
  return [
    "(version 1)",
    "(allow default)",

    // Writes: the Workspace, temporary files, newcode's cache, and a
    // worktree's git folders.
    "(deny file-write*)",
    `(allow file-write* (subpath "/dev") ${subpaths([...writable, ...outsideGit])})`,
    // What can make git run a command later, outside the sandbox. Renaming
    // `.git` and making a new one would get around the rest, and so would
    // pointing a worktree's `.git` file at a folder with a config of its own.
    `(deny file-write* ${subpaths(git.dirs.map((dir) => path.join(dir, "hooks")))} ${literals(
      git.dirs.flatMap((dir) => [
        path.join(dir, "config"),
        path.join(dir, "config.worktree"),
      ]),
    )} ${literals([path.join(workspace, ".git", "hooks"), path.join(workspace, ".git", "config")])})`,
    `(deny file-write* ${literals([git.dotGit])})`,

    // A secret is known by its name, so it has to keep it. A folder that holds
    // one keeps its own: among packages, keys can be read.
    `(deny file-write-unlink (require-all (subpath ${quote(workspace)}) (require-any ${SECRET_ENV} (regex #"${KEY_FILE}")) (require-not (regex #"${PACKAGE_FOLDER}"))) ${literals(
      [...foldersUpFrom(workspace), ...secrets.folders, ...secrets.targets],
    )} ${subpaths(homeFolders)} ${literals(
      // For a Workspace that is the home folder, or in it.
      [...homeFiles, ...homeFiles.flatMap(foldersUpFrom)],
    )})`,

    // Reads: everything but secrets.
    `(deny file-read-data ${SECRET_ENV} ${literals(secrets.targets)} ${subpaths(
      homeFolders,
    )} ${literals(homeFiles)} ${subpaths(ownDirs)})`,
    // Keys, but not the certificates that packages bring, nor the system's.
    `(deny file-read-data (require-all (regex #"${KEY_FILE}") (require-any ${subpaths(
      [workspace, ...home],
    )}) (require-not (regex #"${PACKAGE_FOLDER}"))))`,
    `(deny file-write* ${subpaths(ownDirs)})`,
    // Nobody is asked about the user's own definitions before their use, so no
    // script may change one. Not a project's: they are asked about again, and
    // `git switch` would leave the old ones behind without failing.
    ...definitions.map((place) => denyDefinitions(place, workspace)),

    // Other programs: through local sockets (Docker, ssh-agent, tmux), but
    // not the one that looks up names.
    "(deny network-outbound (remote unix-socket))",
    '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',

    // Other apps: they would run outside the sandbox.
    `(deny process-exec ${literals(APP_PROGRAMS)})`,
    "(deny appleevent-send)",
    '(deny mach-lookup (global-name-regex #"^com\\.apple\\.lsd\\.") (global-name "com.apple.pasteboard.1"))',
  ].join("\n");
}

/** The folder and all above it, in case they are in a temporary one. */
function foldersUpFrom(folder: string): string[] {
  const parent = path.dirname(folder);
  return parent === folder ? [] : [folder, ...foldersUpFrom(parent)];
}

/** The files, and every folder that could be moved away with them. */
function denyDefinitions(
  { folder, linked }: DefinitionPlace,
  workspace: string,
): string {
  const folders: string[] = [];
  for (
    let each = folder;
    each !== workspace && each !== path.dirname(each);
    each = path.dirname(each)
  ) {
    folders.push(each);
    if (!each.startsWith(workspace + path.sep)) {
      break;
    }
  }
  const files = folder.includes('"')
    ? subpaths([folder])
    : `(regex #"^${folder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[^/]+\\.md$")`;
  return `(deny file-write* ${files} ${literals([...folders, ...linked])})`;
}
