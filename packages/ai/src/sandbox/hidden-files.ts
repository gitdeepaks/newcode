/**
 * The files in a project that the sandbox hides because they may hold a
 * secret (ADR-0017). The macOS profile is built from these patterns, and
 * `git_commit`, which runs outside the sandbox, never commits what they match.
 * They are regular expressions on a path that begins with `/`.
 */

/** `.env`, and every file named like it: `.env.local`, `.env.example`. */
export const ENV_FILE = String.raw`/\.env[^/]*$`;
/** Keys and certificates of the project's own. */
export const KEY_FILE = String.raw`\.(pem|key|p12|pfx)$`;
/** Where packages bring certificates of theirs, which stay readable. */
export const PACKAGE_FOLDER = String.raw`/(node_modules|site-packages)/`;

const envFile = new RegExp(ENV_FILE);
const keyFile = new RegExp(KEY_FILE);
const packageFolder = new RegExp(PACKAGE_FOLDER);

/** Whether the sandbox hides a file of the project, named from its root. */
export function isHiddenFile(file: string): boolean {
  const named = `/${file.replaceAll("\\", "/").replace(/^\/+/, "")}`;
  return (
    envFile.test(named) || (keyFile.test(named) && !packageFolder.test(named))
  );
}
