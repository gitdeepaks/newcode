import { withoutSecrets } from "newcode-ai/env";
import {
  buildClerkFrontendApi,
  buildClerkOAuthClientId,
  buildServerUrl,
} from "./build-env";
import { readPassEnv } from "./pass-env";

/** What the terminal library, `/copy` and opening a browser go by. */
const OWN =
  /^(?:(?:OTUI|OPENTUI|WSL)_\w+|SHOW_CONSOLE|TMUX|TERMUX_VERSION|VHS_RECORD|WT_SESSION|ALACRITTY_(?:LOG|SOCKET)|BROWSER|DESKTOP_SESSION|DBUS_SESSION_BUS_ADDRESS)$/;

/** A release has these built in. */
const isDevelopment =
  buildServerUrl === undefined ||
  buildClerkFrontendApi === undefined ||
  buildClerkOAuthClientId === undefined;
const DEVELOPMENT = [
  "SERVER_URL",
  "CLERK_FRONTEND_API",
  "CLERK_OAUTH_CLIENT_ID",
  "CLERK_OAUTH_REDIRECT_URI",
];

const ownEnv = () =>
  withoutSecrets({
    passEnv: readPassEnv(),
    isOwn: (name) =>
      OWN.test(name) || (isDevelopment && DEVELOPMENT.includes(name)),
  });

/**
 * Whether other programs can still read the user's variables from this
 * process. Bun can't start again in place before 1.3.14.
 */
export const keepsSecrets = (): boolean => ownEnv() !== null;

/** The safety flags of `bin/newcode`, whatever Bun says it was given. */
const FLAGS = ["--no-env-file", "--config=/dev/null"];

/**
 * Starts newcode again in this same process, without the variables that could
 * be secrets. Deleting them from `process.env` isn't enough: the system keeps
 * what a process was started with, and shows it to any program of the user's.
 *
 * Call it before anything of the project is read or run. It comes back only
 * if there is nothing to leave out, or it can't be done.
 */
export function restartWithoutSecrets(): void {
  const env = ownEnv();
  if (env === null || process.execve === undefined) {
    return;
  }
  const flags = new Set([...FLAGS, ...process.execArgv]);
  try {
    process.execve(
      process.execPath,
      [process.execPath, ...flags, ...process.argv.slice(1)],
      env,
    );
  } catch {
    // newcode still works; /permissions says what this means.
  }
}
