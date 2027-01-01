/**
 * The environment for commands the agent starts. They get only variables
 * known to be harmless, because what they print goes to the model: newcode's
 * own environment can hold API keys (ADR-0016).
 */

import { z } from "zod";

/** Their names, in capitals: Windows ignores case. */
const PASSED = new Set(
  `
  PATH HOME USER LOGNAME SHELL TERM COLORTERM TERM_PROGRAM TERM_PROGRAM_VERSION
  LANG LANGUAGE TZ TMPDIR TMP TEMP EDITOR VISUAL PAGER LESS COLUMNS LINES
  NO_COLOR FORCE_COLOR CLICOLOR CLICOLOR_FORCE CI DISPLAY
  WAYLAND_DISPLAY XAUTHORITY SSH_AUTH_SOCK HOSTNAME
  TERMINFO TERMINFO_DIRS COLORFGBG LS_COLORS LSCOLORS LESSCHARSET MANPATH

  NODE_ENV APP_ENV RAILS_ENV RACK_ENV FLASK_ENV MIX_ENV DJANGO_SETTINGS_MODULE
  HOST PORT DEBUG LOG_LEVEL NODE_OPTIONS RUST_LOG RUST_BACKTRACE
  PYTHONUNBUFFERED PYTHONDONTWRITEBYTECODE

  SYSTEMROOT SYSTEMDRIVE WINDIR COMSPEC PATHEXT USERPROFILE USERNAME APPDATA
  LOCALAPPDATA PROGRAMDATA PROGRAMFILES HOMEDRIVE HOMEPATH OS
  NUMBER_OF_PROCESSORS PROCESSOR_ARCHITECTURE MSYSTEM

  HOMEBREW_PREFIX HOMEBREW_CELLAR HOMEBREW_REPOSITORY
  BUN_INSTALL PNPM_HOME VOLTA_HOME COREPACK_HOME NODE_PATH DENO_DIR
  DENO_INSTALL NVM_DIR NVM_BIN NVM_INC FNM_DIR FNM_MULTISHELL_PATH
  ASDF_DIR ASDF_DATA_DIR MISE_DATA_DIR MISE_CONFIG_DIR
  PYENV_ROOT VIRTUAL_ENV CONDA_PREFIX CONDA_DEFAULT_ENV PYTHONPATH
  PYTHONHOME POETRY_HOME UV_CACHE_DIR
  RBENV_ROOT RBENV_VERSION GEM_HOME GEM_PATH RUBYLIB
  GOPATH GOROOT GOBIN GOMODCACHE GOCACHE GOTOOLCHAIN
  CARGO_HOME CARGO_TARGET_DIR RUSTUP_HOME RUSTUP_TOOLCHAIN RUSTFLAGS
  JAVA_HOME JDK_HOME MAVEN_HOME M2_HOME GRADLE_HOME GRADLE_USER_HOME
  SDKMAN_DIR ANDROID_HOME ANDROID_SDK_ROOT ANDROID_NDK_HOME FLUTTER_ROOT
  DOTNET_ROOT DEVELOPER_DIR SDKROOT
  CC CXX CPP CFLAGS CXXFLAGS CPPFLAGS LDFLAGS LIBRARY_PATH LD_LIBRARY_PATH
  DYLD_LIBRARY_PATH DYLD_FALLBACK_LIBRARY_PATH PKG_CONFIG_PATH CPATH
  MAKEFLAGS NIX_PATH NIX_PROFILES NIX_SSL_CERT_FILE
  SSL_CERT_FILE SSL_CERT_DIR NODE_EXTRA_CA_CERTS CURL_CA_BUNDLE
  REQUESTS_CA_BUNDLE

  GIT_DIR GIT_WORK_TREE GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME
  GIT_COMMITTER_EMAIL GIT_CONFIG_GLOBAL GIT_SSH GIT_SSH_COMMAND
  `
    .trim()
    .split(/\s+/),
);

/** Addresses that may hold a password, as in `http://me:secret@proxy`. */
const PROXIES = /^(?:HTTPS?|ALL|NO|FTP)_PROXY$/;

function isPassed(name: string, value: string, extra: readonly string[]) {
  const upper = name.toUpperCase();
  return (
    extra.includes(name) ||
    PASSED.has(upper) ||
    /^(?:LC|XDG)_/.test(upper) ||
    (PROXIES.test(upper) && !value.includes("@"))
  );
}

/** `env` with what commands may see. `extra` are names the user added. */
export function shellEnv(
  extra: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const passed: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && isPassed(name, value, extra)) {
      passed[name] = value;
    }
  }
  return passed;
}

/**
 * The names that newcode left out when it started again, as JSON. With its
 * process id, which the restart keeps: what another newcode left is no sign
 * that this one did it.
 */
const LEFT_BEHIND = "NEWCODE_LEFT_BEHIND";

const leftBehindSchema = z.object({
  pid: z.number(),
  names: z.array(z.string()),
});

function leftBehind(env: NodeJS.ProcessEnv): string[] | null {
  try {
    const left = leftBehindSchema.parse(JSON.parse(env[LEFT_BEHIND] ?? ""));
    return left.pid === process.pid ? left.names : null;
  } catch {
    return null;
  }
}

/**
 * The environment for newcode itself: any program of the user's can read what
 * a process was started with, also from the sandbox (ADR-0016). Has what
 * commands get, and what `isOwn` says that newcode needs. Null if there is
 * nothing to leave out, or if that was done already, so it can't go on
 * forever.
 */
export function withoutSecrets(
  {
    passEnv,
    isOwn,
  }: {
    passEnv: readonly string[];
    isOwn: (name: string) => boolean;
  },
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> | null {
  if (leftBehind(env) !== null) {
    return null;
  }
  const kept: Record<string, string> = {};
  const names: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) {
      continue;
    }
    if (
      isPassed(name, value, passEnv) ||
      isOwn(name) ||
      SET_BY_BASH.test(name) ||
      // newcode can't reach its server without it, password or not.
      PROXIES.test(name.toUpperCase())
    ) {
      kept[name] = value;
    } else if (name !== LEFT_BEHIND) {
      names.push(name);
    }
  }
  return names.length === 0
    ? null
    : {
        ...kept,
        [LEFT_BEHIND]: JSON.stringify({ pid: process.pid, names }),
      };
}

/** Bash sets these by itself, whatever it is given. */
const SET_BY_BASH = /^(?:PWD|OLDPWD|SHLVL|_)$/;

/** The names that `shellEnv` leaves out, or that newcode started without. */
export function withheldNames(
  extra: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const passed = shellEnv(extra, env);
  const names = Object.keys(env).filter(
    (name) =>
      env[name] !== undefined &&
      !(name in passed) &&
      !SET_BY_BASH.test(name) &&
      name !== LEFT_BEHIND,
  );
  return [...names, ...(leftBehind(env) ?? [])].sort();
}

/** Names in what is said about them, so a long list doesn't hide the rest. */
const MAX_NAMED = 5;

const MISSING =
  "(?:missing|required|undefined|unset|unbound|empty|KeyError|not (?:set|found|defined|provided|configured)|must (?:set|provide|be set)|could not (?:find|load))";
const VARIABLE =
  "(?:env(?:ironment)?[ _]?var(?:iable)?s?|api[ _-]?keys?|(?:access|auth) tokens?|credentials)";

const SAYS_MISSING = new RegExp(`\\b${MISSING}\\b`, "i");

/** A failure that sounds like a missing variable, without its name. */
const SOUNDS_MISSING = new RegExp(
  `\\b${MISSING}\\b.{0,60}\\b${VARIABLE}\\b|\\b${VARIABLE}\\b.{0,60}\\b${MISSING}\\b|\\bno ${VARIABLE}\\b`,
  "i",
);

/** How far from its name, in lines, an error may say that it is missing. */
const NEARBY = 4;

/** What a test is called says nothing about what is missing here. */
const TEST_NAME =
  /^\s*(?:\((?:pass|fail|skip|todo)\)|[✓✔√✗✘✕×•●]|(?:not )?ok \d|(?:PASS|FAIL)\b|--- (?:PASS|FAIL))/;

/** These print what is in files, which can say anything. */
const PRINTS_FILES =
  /^\s*(?:cd [^&;|]+&&\s*)?(?:cat|head|tail|less|grep|rg|sed|awk|jq|find|ls|git (?:grep|log|diff|show))\b/;

/** Its exit code is that of another command: `bun test 2>&1 | tail -5`. */
const HIDES_FAILURE = /\||;|\n/;

/**
 * The variables that a command seems to miss because `shellEnv` left them
 * out. Names only, never values. Empty if it sounds like one is missing but
 * not which, and null if nothing points to that.
 */
export function missingEnv(
  {
    command = "",
    output,
    exitCode,
  }: { command?: string; output: string; exitCode: number },
  extra: readonly string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): string[] | null {
  const hasFailed = exitCode !== 0;
  const withheld = withheldNames(extra, env).filter(
    // `_` and the like would match by accident, and the script may set it.
    (name) =>
      name.length > 3 &&
      !new RegExp(
        `(?:^|[\\s;&|(])(?:${RegExp.escape(name)}=|(?:for|read)\\s(?:-\\w+\\s)*${RegExp.escape(name)}\\b)`,
      ).test(command),
  );
  if (withheld.length === 0 || (!hasFailed && !HIDES_FAILURE.test(command))) {
    return null;
  }
  // A command that only searches for a name doesn't use it.
  const used = new Set(
    hasFailed
      ? [
          ...command.matchAll(
            /(?:\$\{?|\benv\.|\b(?:getenv|environ|ENV)\W{1,3})(\w+)/g,
          ),
        ].map(([, name]) => name)
      : [],
  );
  const lines = PRINTS_FILES.test(command)
    ? []
    : output.split("\n").filter((line) => !TEST_NAME.test(line));
  const missing = new Set(
    lines
      .filter((_, index) =>
        // Without a failure, only a line that says it by itself counts.
        lines
          .slice(
            Math.max(0, index - (hasFailed ? NEARBY : 0)),
            index + (hasFailed ? NEARBY : 0) + 1,
          )
          .some((line) => SAYS_MISSING.test(line)),
      )
      .flatMap((line) => line.match(/\w+/g) ?? []),
  );
  const named = withheld.filter((name) => missing.has(name) || used.has(name));
  if (named.length > 0) {
    return named.slice(0, MAX_NAMED);
  }
  const soundsMissing =
    hasFailed &&
    lines.some(
      (line) =>
        SOUNDS_MISSING.test(line) &&
        // With a name, it is one that the user doesn't have either.
        !/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/.test(line),
    );
  return soundsMissing ? [] : null;
}

/** What the model is told about them. */
export function missingEnvNote(names: readonly string[]): string {
  return names.length === 0
    ? `[This may be because newcode keeps variables that could be secrets from commands. Only the user can pass one on, with "passEnv" in newcode's config.json and a new start of newcode.]`
    : `[newcode kept ${names.join(", ")} from this command, since it may be a secret. Only the user can change that, by adding the name to "passEnv" in newcode's config.json and starting newcode again.]`;
}
