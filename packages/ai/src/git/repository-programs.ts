import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { QUIET_GIT, readSettings, type Setting } from "./read-only-git";

/** A setting of a repository's own that names a program for git to start. */
export type ProgramSetting = {
  /** The setting, or the hook. */
  name: string;
  /** As git gives it to the shell: not for a terminal as it is. */
  program: string;
  /** The submodule it is for, from the project's root; else empty. */
  folder: string;
  /** Another one for every change of the above, or of a hook's content. */
  digest: string;
};

/** `git log`, `status` and the like, or `git commit`. */
export type GitUse = "reading" | "committing";

const STARTED: Record<GitUse, RegExp> = {
  reading:
    /^(?:core\.(?:fsmonitor|alternaterefscommand)|diff\.external|diff\..*\.(?:command|textconv)|filter\..*\.(?:clean|smudge|process)|gpg\.(?:.*\.)?(?:program|defaultkeycommand))$/s,
  // It runs without a monitor (see `tools/git-tools.ts`).
  committing:
    /^(?:filter\..*\.(?:clean|process)|gpg\.(?:.*\.)?(?:program|defaultkeycommand)|gc\.recentobjectshook)$/s,
};

/** A repository with only part of its files gets the others when needed. */
const IS_PARTIAL = /^(?:extensions\.partialclone|remote\..*\.promisor)$/s;
const STARTED_TO_FETCH =
  /^(?:core\.(?:sshcommand|gitproxy|askpass)|credential\.(?:.*\.)?helper|remote\..*\.(?:uploadpack|vcs))$/s;

const isSwitch = (value: string) =>
  /^(?:|true|false|yes|no|on|off|\d+)$/i.test(value);

/** More submodules than this aren't looked at one by one. */
const MAX_FOLDERS = 200;

/**
 * The programs that git may start because the repository's own settings say
 * so. Those in the user's settings are theirs, and aren't in the list. Throws
 * if the settings can't be read.
 */
export async function repositoryPrograms(
  root: string,
  use: GitUse,
  { withSubmodules }: { withSubmodules: boolean },
): Promise<ProgramSetting[]> {
  const programs: ProgramSetting[] = [];
  const folders = [""];
  // It grows on the way: a submodule can have some of its own.
  for (const folder of folders) {
    const cwd = path.join(root, folder);
    const settings = await readSettings(cwd);
    programs.push(
      ...programsIn(settings, use, folder),
      ...(use === "reading" ? await hookIn(cwd, settings, folder) : []),
    );
    if (withSubmodules) {
      const inner = await submodulesIn(cwd);
      folders.push(...inner.map((name) => path.join(folder, name)));
    }
    if (folders.length > MAX_FOLDERS) {
      throw new Error("There are too many submodules.");
    }
  }
  return programs;
}

function programsIn(
  settings: readonly Setting[],
  use: GitUse,
  folder: string,
): ProgramSetting[] {
  const own = settings.filter(({ isUsers }) => !isUsers);
  const isPartial = own.some(({ name }) => IS_PARTIAL.test(name));
  return own.flatMap(({ name, value, bytes }) => {
    const isStarted =
      (STARTED[use].test(name) && !isSwitch(value)) ||
      // Git LFS reads settings in its own way.
      /lfs\.extension\./i.test(`${name}\n${value}`) ||
      (isPartial &&
        ((STARTED_TO_FETCH.test(name) && value !== "") ||
          // `ext::program`, as an address.
          /^(?:remote|url)\..*::/s.test(`${name}\n${value}`)));
    return isStarted
      ? [
          {
            name,
            program: value,
            folder,
            digest: digestOf([folder, name, bytes]),
          },
        ]
      : [];
  });
}

/** The one hook that commands which read can start. */
async function hookIn(
  cwd: string,
  settings: readonly Setting[],
  folder: string,
): Promise<ProgramSetting[]> {
  const name = "post-index-change";
  const setFolder = settings.findLast((each) => each.name === "core.hookspath");
  if (setFolder?.isUsers) {
    return [];
  }
  const shown = await run(cwd, ["rev-parse", "--git-path", `hooks/${name}`]);
  if (shown === null) {
    return [];
  }
  const file = path.resolve(cwd, shown.toString("utf8").replace(/\n$/, ""));
  try {
    await access(file, constants.X_OK);
  } catch {
    return [];
  }
  const content = (await readFile(file)).toString("latin1");
  return [
    {
      name: `the ${name} hook`,
      program: file,
      folder,
      digest: digestOf([folder, name, file, content]),
    },
  ];
}

/** Where other repositories are part of this one, and are there. */
async function submodulesIn(cwd: string): Promise<string[]> {
  const listed = await run(cwd, [
    ...QUIET_GIT.args,
    "ls-files",
    "--stage",
    "--full-name",
    "-z",
  ]);
  const names = (listed?.toString("latin1") ?? "")
    .split("\0")
    .filter((entry) => entry.startsWith("160000 "))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1));
  const found: string[] = [];
  for (const name of names) {
    // Throws for a name that isn't text: it couldn't be looked at.
    const folder = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.from(name, "latin1"),
    );
    try {
      await access(path.join(cwd, folder, ".git"));
      found.push(folder);
    } catch {
      // Not checked out, so git doesn't go there.
    }
  }
  return found;
}

/** Null if git can't do it, as outside a repository. */
async function run(cwd: string, args: string[]): Promise<Buffer | null> {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    env: { ...process.env, ...QUIET_GIT.env },
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stdout, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    proc.exited,
  ]);
  return exitCode === 0 ? Buffer.from(stdout) : null;
}

const digestOf = (parts: readonly string[]) =>
  new Bun.CryptoHasher("sha256").update(JSON.stringify(parts)).digest("hex");
