import { realpathSync } from "node:fs";
import path from "node:path";

/**
 * The files that may hold a secret: the one list for the sandbox, which hides
 * them (ADR-0017), for the file tools, which ask before the model gets one
 * (ADR-0016), and for `@file` and `git_commit`, which refuse them.
 * They are regular expressions on a path that begins with `/`.
 */

/** `.env`, and every file named like it: `.env.local`, `.env.production`. */
export const ENV_FILE = String.raw`/\.env[^/]*$`;
/**
 * But not templates, which show the names a project needs and hold no
 * secrets: `.env.example`, `.env.sample`, `.env.template`, `.env.dist`.
 */
export const ENV_TEMPLATE = String.raw`/\.env[^/]*(\.|-)(example|sample|template|tmpl|dist)$`;
/** Keys and certificates of the project's own. */
export const KEY_FILE = String.raw`\.(pem|key|p12|pfx)$`;
/** The certificates of authorities, which are public. */
export const PUBLIC_CERTIFICATES = String.raw`/cacert\.pem$`;
/** Where packages bring certificates of theirs, which stay readable. */
export const PACKAGE_FOLDER = "/(node_modules|site-packages)/";

/**
 * The user's keys and passwords, from the home folder, and what was typed in
 * a shell, which can hold some. Not `~/.npmrc` and `~/.config/gh`: npm and gh
 * fail without them.
 */
export const HOME_SECRETS = {
  folders: [".ssh", ".aws", ".gnupg", ".kube", ".zsh_sessions"],
  files: [
    ".netrc",
    ".pgpass",
    ".git-credentials",
    ".config/git/credentials",
    ".docker/config.json",
    ".zsh_history",
    ".bash_history",
    ".local/share/fish/fish_history",
    ".python_history",
    ".node_repl_history",
    ".psql_history",
    ".mysql_history",
  ],
};

// In any case, as the system's own rules: `.ENV` opens `.env` on a Mac.
const envFile = new RegExp(ENV_FILE, "i");
const envTemplate = new RegExp(ENV_TEMPLATE, "i");
const keyFile = new RegExp(KEY_FILE, "i");
const packageFolder = new RegExp(PACKAGE_FOLDER);

/** Whether it shows only which names a project's `.env` needs. */
export function isTemplate(file: string): boolean {
  return envTemplate.test(file);
}

/** Whether the sandbox hides a file of the project, named from its root. */
export function isHiddenFile(file: string): boolean {
  const named = `/${file.replaceAll("\\", "/").replace(/^\/+/, "")}`;
  return (
    (envFile.test(named) && !envTemplate.test(named)) ||
    (keyFile.test(named) && !packageFolder.test(named))
  );
}

/**
 * Whether the sandbox hides a real path because of where it is: the user's
 * keys, and newcode's own folders. Matters when a project holds them, as the
 * home folder does.
 */
export function isHiddenAtHome(
  realFile: string,
  { home, ownDirs }: { home: string; ownDirs: readonly string[] },
): boolean {
  return isWithinAny(realFile, hiddenAtHome({ home, ownDirs }));
}

/**
 * Tells of absolute paths whether the file may hold a secret. Pass the path
 * as it was named and the real one: a link called `.env` is one, and so is a
 * link to one. Looks up the user's folders once, for a search of many files.
 */
export function createSecretCheck({
  root,
  home,
  ownDirs,
}: {
  root: string;
  home: string;
  ownDirs: readonly string[];
}): (file: string) => boolean {
  const atHome = hiddenAtHome({ home, ownDirs });
  return (file) =>
    isHiddenFile(path.relative(root, file)) || isWithinAny(file, atHome);
}

function hiddenAtHome({
  home,
  ownDirs,
}: {
  home: string;
  ownDirs: readonly string[];
}): string[] {
  const secrets = [...HOME_SECRETS.folders, ...HOME_SECRETS.files].map((name) =>
    path.join(home, name),
  );
  return [...secrets, ...ownDirs].flatMap((each) => [each, realPathOr(each)]);
}

function isWithinAny(file: string, folders: readonly string[]): boolean {
  return folders.some(
    (each) => file === each || file.startsWith(each + path.sep),
  );
}

function realPathOr(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}
