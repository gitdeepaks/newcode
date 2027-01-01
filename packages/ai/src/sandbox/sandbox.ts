import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { definitionPlaces } from "../definitions/definition-places";
import { commandsCanWriteTo } from "../processes/outside-program";
import { gitFolders, macosProfile } from "./macos";
import { createSecretMarks } from "./secret-marks";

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
        options?: {
          /**
           * For what goes on while the user works, such as a dev server. It
           * can't move or delete secrets, as there may be new ones.
           */
          keepsRunning?: boolean;
        },
      ): Promise<{ argv: string[]; env: Record<string, string | undefined> }>;
    }
  | {
      isOn: false;
      /** Why not, for the user. */
      reason: string;
      /** There is one, and the user let this command out of it. */
      isLetOut?: true;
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
  // Without a sandbox too: what lies there is still the project's.
  commandsCanWriteTo([workspace, ...tempDirs, cacheDir]);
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
  const temps = realPaths(tempDirs);
  const homes = [home, ...realPaths([home])];
  const git = gitFolders(root);
  commandsCanWriteTo(git.dirs);
  const places = {
    workspace: root,
    git,
    writable: [root, ...temps, cache],
    cache,
    // A setting newcode can't read must not be readable through a link.
    ownDirs: [...ownDirs, ...realPaths(ownDirs)],
    definitions: definitionPlaces({ root, userDir }).filter(
      ({ isUsers }) => isUsers,
    ),
    home: homes,
  };
  const marksNow = createSecretMarks({
    // Too much to look through, and the system asks the user about some of it.
    workspace: homes.some((each) => isWithin(each, root)) ? null : root,
    writable: temps,
  });

  // A sandbox can't start inside another one, and the system can change. But
  // the secrets of a project have no part in it: they could turn it off.
  const profile = macosProfile({
    ...places,
    secrets: { isComplete: false, open: [], closed: [], keepNames: true },
  });
  const probe = Bun.spawnSync([SANDBOX_EXEC, "-p", profile, "/usr/bin/true"], {
    stdout: "ignore",
    stderr: "pipe",
  });
  if (probe.exitCode !== 0) {
    const said = probe.stderr.toString().trim().split("\n")[0];
    return {
      isOn: false,
      reason: `sandbox-exec doesn't start here${said ? `: ${said}` : ""}`,
    };
  }

  return {
    isOn: true,
    async wrap(argv, env, { keepsRunning = false } = {}) {
      const secrets = { ...(await marksNow()), keepNames: keepsRunning };
      return {
        argv: [
          SANDBOX_EXEC,
          "-p",
          macosProfile({ ...places, secrets }),
          ...argv,
        ],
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

function isWithin(file: string, folder: string): boolean {
  return file === folder || file.startsWith(path.join(folder, path.sep));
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
    ? "newcode: this may have been stopped by newcode's sandbox. Commands in it can write only to the project, the temporary folders and a cache; can't read secrets such as .env files, keys or ~/.ssh, nor change their mode or times; and can't reach local sockets (Docker, ssh-agent, tmux) or other apps. If the command really needs more, run it again with `outsideSandbox` saying why: the user is asked."
    : null;
}
