/**
 * The names and places of files that may hold a secret: the one list for the
 * sandbox, which hides them (ADR-0017), and for newcode's own tools. Those
 * ask `secret-files.ts`, which also knows one that got another name.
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
