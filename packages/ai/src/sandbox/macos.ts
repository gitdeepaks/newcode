import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { DefinitionPlace } from "../definitions/definition-places";
import {
  ENV_FILE,
  ENV_TEMPLATE,
  HOME_SECRETS,
  KEY_FILE,
  PACKAGE_FOLDER,
  PUBLIC_CERTIFICATES,
} from "./hidden-files";
import { SECRET_MARK, type SecretMarks } from "./secret-marks";

/** Where git keeps what can make it run a command: hooks and settings. */
export type GitFolders = {
  /** `.git` in the Workspace, a folder or a file. */
  dotGit: string;
  /** The folders with `hooks` and `config`: two in a worktree. */
  dirs: string[];
};

/**
 * Read from the files, so that git's variables can't point elsewhere. Commands
 * may write to these, and the files can come with a download or from an
 * earlier command: a folder that isn't one of git's is left out.
 */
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
    const commonFile = path.join(gitDir, "commondir");
    if (!existsSync(commonFile)) {
      // Not a worktree: everything is in one folder.
      return { dotGit, dirs: isGitFolder(gitDir) ? [gitDir] : [] };
    }
    const line = readFileSync(commonFile, "utf8").trim();
    const common = realpathSync(path.resolve(gitDir, line));
    // Git always makes a worktree's folder in `worktrees` of the other.
    const isWorktree =
      path.dirname(gitDir) === path.join(common, "worktrees") &&
      isGitFolder(common);
    return { dotGit, dirs: isWorktree ? [gitDir, common] : [] };
  } catch {
    // No repository yet: `git init` would make one here.
    return { dotGit, dirs: [dotGit] };
  }
}

/** As git itself tells one from another folder. */
const isGitFolder = (folder: string) =>
  ["HEAD", "objects", "refs"].every((name) =>
    existsSync(path.join(folder, name)),
  );

/** A string in the profile's language. */
const quote = (text: string) =>
  `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const subpaths = (paths: readonly string[]) =>
  paths.map((each) => `(subpath ${quote(each)})`).join(" ");
const literals = (paths: readonly string[]) =>
  paths.map((each) => `(literal ${quote(each)})`).join(" ");

/** `.env` files, but not their templates. */
const SECRET_ENV = `(require-all (regex #"${ENV_FILE}") (require-not (regex #"${ENV_TEMPLATE}")))`;

/**
 * For what stays closed also with a mark. A rule for one of these permissions
 * counts more than a later one for `file-write*`, which includes them.
 */
const WRITES = "file-write* file-write-data file-write-unlink file-write-xattr";
const SECRET_NAMES = `(require-any ${SECRET_ENV} (regex #"${KEY_FILE}"))`;
const MARKED = `(vnode-type REGULAR-FILE) (file-mode #o${SECRET_MARK.toString(8)})`;

/** Programs that start or steer other apps, outside the sandbox. */
const APP_PROGRAMS = [
  "/usr/bin/osascript",
  "/usr/bin/open",
  "/usr/bin/automator",
  "/usr/bin/shortcuts",
];

/**
 * The profile for `sandbox-exec` (ADR-0017). Its rules are read in order, and
 * the last that matches wins, but only among those for the same permission. All paths are real ones: the rules see the path
 * a link points to.
 */
export function macosProfile({
  workspace,
  git,
  writable,
  cache,
  ownDirs,
  definitions,
  secrets,
  home,
}: {
  workspace: string;
  git: GitFolders;
  /** With the Workspace and `cache`. */
  writable: readonly string[];
  /** newcode's own, where package managers clone from. */
  cache: string;
  ownDirs: readonly string[];
  /** The user's slash commands and agents, where their links lead. */
  definitions: readonly DefinitionPlace[];
  secrets: SecretMarks & {
    /**
     * Whether a command could still find one without a mark, by its name. Then
     * none with such a name may be moved, and so not deleted either: the system
     * has one permission for both.
     */
    keepNames: boolean;
  };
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
  const goesByNames = secrets.keepNames || !secrets.isComplete;
  /** Where keys can be read: only in packages, and only while all have marks. */
  const publicKeys = secrets.isComplete
    ? `(regex #"${PACKAGE_FOLDER}")`
    : `(require-all (regex #"${PACKAGE_FOLDER}") (regex #"${PUBLIC_CERTIFICATES}"))`;
  return [
    "(version 1)",
    "(allow default)",

    // Writes: the Workspace, temporary files, newcode's cache, and a
    // worktree's git folders.
    "(deny file-write*)",
    `(allow file-write* (subpath "/dev") ${subpaths([...writable, ...outsideGit])})`,
    // A secret can be overwritten and deleted, and `cp` writes attributes too.
    // But nothing else about it changes, or the mark could be taken off: there
    // are more ways than `chmod`. What stays closed below names `WRITES`.
    `(deny file-write* (require-all ${MARKED}))`,
    `(allow file-write-data file-write-unlink file-write-xattr (require-all ${MARKED} (require-any ${subpaths([...writable, ...outsideGit])})))`,
    // What can make git run a command later, outside the sandbox. Renaming
    // `.git` and making a new one would get around the rest, and so would
    // pointing a worktree's `.git` file at a folder with a config of its own.
    `(deny ${WRITES} ${subpaths(git.dirs.map((dir) => path.join(dir, "hooks")))} ${literals(
      git.dirs.flatMap((dir) => [
        path.join(dir, "config"),
        path.join(dir, "config.worktree"),
        // Git would read all of its settings in the folder that it names.
        path.join(dir, "commondir"),
      ]),
    )} ${literals([path.join(workspace, ".git", "hooks"), path.join(workspace, ".git", "config"), path.join(workspace, ".git", "commondir")])})`,
    `(deny ${WRITES} ${literals([git.dotGit])})`,

    // What the rules know by its path has to stay there: the project with its
    // git settings, and the secrets of a home folder that is in a writable one.
    `(deny file-write-unlink ${literals([
      ...new Set([
        ...foldersUpFrom(workspace),
        ...homeFiles,
        ...[...homeFiles, ...homeFolders, ...ownDirs].flatMap(foldersUpFrom),
        ...secrets.closed.flatMap(foldersUpFrom),
      ]),
    ])} ${subpaths(homeFolders)})`,
    ...(goesByNames ? [`(deny file-write-unlink ${SECRET_NAMES})`] : []),
    // The system clones a folder without looking at the files in it.
    `(deny file-clone (require-all (vnode-type DIRECTORY) (require-not (require-any ${subpaths(goesByNames ? [cache] : writable)}))))`,

    // Reads: everything but secrets.
    `(deny file-read-data ${SECRET_ENV})`,
    // Keys, but not the certificates that packages bring, nor the system's.
    `(deny file-read-data (require-all (regex #"${KEY_FILE}") (require-any ${subpaths(
      [workspace, ...home],
    )}) (require-not ${publicKeys})))`,
    // Git can show these anyway, and has to read them itself.
    ...(secrets.open.length > 0
      ? [`(allow file-read-data ${literals(secrets.open)})`]
      : []),
    `(deny file-read-data ${literals(secrets.closed)} ${subpaths(
      homeFolders,
    )} ${literals(homeFiles)} ${subpaths(ownDirs)})`,
    `(deny file-read-data (require-all ${MARKED}))`,
    // Without a path, it would close everything.
    ...(ownDirs.length > 0 ? [`(deny ${WRITES} ${subpaths(ownDirs)})`] : []),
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
  return `(deny ${WRITES} ${files} ${literals([...folders, ...linked])})`;
}
