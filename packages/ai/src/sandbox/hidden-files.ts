import { realpathSync } from "node:fs";
import path from "node:path";

/**
 * The files in a project that the sandbox hides because they may hold a
 * secret (ADR-0017). The macOS profile is built from these patterns, and
 * `git_commit`, which runs outside the sandbox, never commits what they match.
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
/** Where packages bring certificates of theirs, which stay readable. */
export const PACKAGE_FOLDER = String.raw`/(node_modules|site-packages)/`;

/** The user's keys and passwords, from the home folder. */
export const HOME_SECRETS = {
  folders: [".ssh", ".aws", ".gnupg"],
  files: [".netrc", ".pgpass"],
};

const envFile = new RegExp(ENV_FILE);
const envTemplate = new RegExp(ENV_TEMPLATE);
const keyFile = new RegExp(KEY_FILE);
const packageFolder = new RegExp(PACKAGE_FOLDER);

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
  const secrets = [...HOME_SECRETS.folders, ...HOME_SECRETS.files].map((name) =>
    path.join(home, name),
  );
  return [...secrets, ...ownDirs].some((hidden) =>
    [hidden, realPathOr(hidden)].some(
      (each) => realFile === each || realFile.startsWith(each + path.sep),
    ),
  );
}

function realPathOr(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}
