import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { definitionPlaces } from "../definitions/definition-places";
import { findSecretPlaces } from "./hidden-files";
import { gitFolders, macosProfile } from "./macos";

/**
 * Where `bash` and Checks run (ADR-0017). Commands in it can write only to the
 * Workspace, the temporary folders and a cache of newcode's own, can't read
 * secrets, and can't reach other programs through local sockets or other apps
 * through Apple Events. The network is open.
 */
export type Sandbox =
  | {
      isOn: true;
      /** The command and its variables, so that they run in the sandbox. */
      wrap(
        argv: readonly string[],
        env: Readonly<Record<string, string | undefined>>,
      ): { argv: string[]; env: Record<string, string | undefined> };
    }
  | {
      isOn: false;
      /** Why not, for the user. */
      reason: string;
    };

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

export function createSandbox({
  workspace,
  enabled,
  cacheDir,
  ownDirs = [],
  userDir = null,
  home = homedir(),
  tempDirs = ["/tmp", tmpdir()],
  platform = process.platform,
}: {
  workspace: string;
  /** False when the user turned it off in their config. */
  enabled: boolean;
  /** newcode's cache for package managers, made if it isn't there. */
  cacheDir: string;
  /** newcode's own settings and records: never read or written. */
  ownDirs?: readonly string[];
  /** The user's `~/.config/newcode`. Its slash commands and agents are never written. */
  userDir?: string | null;
  home?: string;
  /** Where commands may write temporary files. */
  tempDirs?: readonly string[];
  platform?: NodeJS.Platform;
}): Sandbox {
  if (!enabled) {
    return { isOn: false, reason: '"sandbox" is false in your config.json' };
  }
  if (platform === "linux") {
    return {
      isOn: false,
      reason: "newcode's sandbox for Linux is still experimental",
    };
  }
  if (platform !== "darwin") {
    return { isOn: false, reason: "newcode has no sandbox for this system" };
  }
  if (!existsSync(SANDBOX_EXEC)) {
    return { isOn: false, reason: `${SANDBOX_EXEC} is missing` };
  }
  try {
    mkdirSync(cacheDir, { recursive: true });
  } catch {
    return { isOn: false, reason: `newcode can't make ${cacheDir}` };
  }

  const root = realpathSync(workspace);
  const cache = realpathSync(cacheDir);
  const places = {
    workspace: root,
    git: gitFolders(root),
    writable: [root, ...realPaths(tempDirs), cache],
    // A setting newcode can't read must not be readable through a link.
    ownDirs: [...ownDirs, ...realPaths(ownDirs)],
    definitions: definitionPlaces({ root, userDir }).filter(
      ({ isUsers }) => isUsers,
    ),
    home: [home, ...realPaths([home])],
  };
  const secretsNow = keepFresh(() => findSecretPlaces(root));
  const profileNow = () => macosProfile({ ...places, secrets: secretsNow() });

  // A sandbox can't start inside another one, and the system can change.
  const probe = Bun.spawnSync(
    [SANDBOX_EXEC, "-p", profileNow(), "/usr/bin/true"],
    { stdout: "ignore", stderr: "pipe" },
  );
  if (probe.exitCode !== 0) {
    const said = probe.stderr.toString().trim().split("\n")[0];
    return {
      isOn: false,
      reason: `sandbox-exec doesn't start here${said ? `: ${said}` : ""}`,
    };
  }

  return {
    isOn: true,
    wrap(argv, env) {
      return {
        argv: [SANDBOX_EXEC, "-p", profileNow(), ...argv],
        env: {
          ...env,
          // Bun reads `.env` before anything else, and the sandbox hides it.
          BUN_OPTIONS: [env.BUN_OPTIONS, "--no-env-file"]
            .filter((part) => part !== undefined && part !== "")
            .join(" "),
          // The user's own caches are closed: a changed package left there
          // would reach their other projects.
          XDG_CACHE_HOME: cache,
          BUN_INSTALL_CACHE_DIR: path.join(cache, "bun"),
          npm_config_cache: path.join(cache, "npm"),
        },
      };
    },
  };
}

/** The share of the time that looking again may take, in a huge project. */
const SEARCH_SHARE = 0.1;

/** Looks again when it is asked, unless the last look was slow and recent. */
function keepFresh<T>(look: () => T): () => T {
  let found: { value: T; until: number } | null = null;
  return () => {
    const start = performance.now();
    if (found === null || start >= found.until) {
      const value = look();
      const end = performance.now();
      found = { value, until: end + (end - start) / SEARCH_SHARE };
    }
    return found.value;
  };
}

function realPaths(paths: readonly string[]): string[] {
  return paths.flatMap((each) => {
    try {
      return [realpathSync(each)];
    } catch {
      return [];
    }
  });
}

/**
 * What to add to a command's output when the sandbox may have stopped it.
 * The system only says "Operation not permitted", and a model would look
 * for a bug in the project.
 */
export function sandboxNote(output: string): string | null {
  return /Operation not permitted|not permitted by sandbox|deny\(\d+\)/i.test(
    output,
  )
    ? "newcode: this may have been stopped by newcode's sandbox. Commands in it can write only to the project, the temporary folders and a cache; can't read, move or delete secrets such as .env files, keys or ~/.ssh; and can't reach local sockets (Docker, ssh-agent, tmux) or other apps. If the command really needs more, run it again with `outsideSandbox` saying why: the user is asked."
    : null;
}
