import { constants } from "node:fs";
import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { outsideProgram } from "../processes/outside-program";
import { readOnlyGit, readSettings, type Setting } from "./read-only-git";

/** A setting of a repository's own that names a program for git to start. */
export const programSettingSchema = z.object({
  /** The setting, or the hook. */
  name: z.string(),
  /** As git gives it to the shell: not for a terminal as it is. */
  program: z.string(),
  /** The submodule it is for, from the repository's root; else empty. */
  folder: z.string(),
  /** Another one for every change of the above, or of a hook's content. */
  digest: z.string(),
});
export type ProgramSetting = z.infer<typeof programSettingSchema>;

/**
 * `git log`, `status` and the like, `git commit`, `git push`, or what git does
 * in a repository that gets a push.
 */
export type GitUse = "reading" | "committing" | "pushing" | "receiving";

const STARTED: Record<GitUse, RegExp> = {
  reading:
    /^(?:core\.(?:fsmonitor|alternaterefscommand)|diff\.external|diff\..*\.(?:command|textconv)|filter\..*\.(?:clean|smudge|process)|merge\..*\.driver|gpg\.(?:.*\.)?(?:program|defaultkeycommand))$/s,
  // It runs without a monitor, and the project's hooks in the sandbox. Without
  // one, any commit is asked about (see `tools/git-tools.ts`).
  committing:
    /^(?:filter\..*\.(?:clean|process)|gpg\.(?:.*\.)?(?:program|defaultkeycommand)|gc\.recentobjectshook)$/s,
  // What connects to the remote, by git's manual, and signs the push. The
  // address can name a program too (see `push-programs.ts`).
  pushing:
    /^(?:core\.(?:sshcommand|gitproxy|askpass|alternaterefscommand)|credential\.(?:.*\.)?helper|remote\..*\.(?:receivepack|uploadpack|vcs)|gpg\.(?:.*\.)?(?:program|defaultkeycommand))$/s,
  receiving:
    /^(?:core\.(?:fsmonitor|alternaterefscommand)|filter\..*\.(?:clean|smudge|process)|gpg\.(?:.*\.)?(?:program|defaultkeycommand)|gc\.recentobjectshook|hook\..*\.command)$/s,
};

/** A repository with only part of its files gets the others when needed. */
const IS_PARTIAL = /^(?:extensions\.partialclone|remote\..*\.promisor)$/s;
const STARTED_TO_FETCH =
  /^(?:core\.(?:sshcommand|gitproxy|askpass)|credential\.(?:.*\.)?helper|remote\..*\.(?:uploadpack|vcs))$/s;

const isSwitch = (value: string) =>
  /^(?:|true|false|yes|no|on|off|\d+)$/i.test(value);

/** With more submodules than this, it takes too long to look at each. */
const MAX_REPOSITORIES = 200;

/**
 * The programs that git may start because the repository's own settings say
 * so. Those in the user's settings are theirs, and aren't in the list. Throws
 * if that can't be found out: the settings can't be read, or there are too
 * many submodules.
 */
export async function repositoryPrograms(
  root: string,
  use: GitUse,
  { withSubmodules }: { withSubmodules: boolean },
): Promise<ProgramSetting[]> {
  const settings = await readSettings(root);
  const programs = programsIn(settings, use, "");
  if (use === "reading") {
    programs.push(...(await hookIn(root, settings)));
  }
  // Git looks at all of the repository, also from a folder in it.
  const top = withSubmodules ? await pathFrom(root, ["--show-toplevel"]) : null;
  if (top === null) {
    return programs;
  }

  const seen = new Set<string>();
  const folders = await submodulesIn(top);
  // It grows on the way: a submodule can have some of its own.
  for (const folder of folders) {
    const cwd = path.join(top, folder);
    const inner = await readSettings(cwd);
    programs.push(...programsIn(inner, use, folder));
    if (use === "reading") {
      programs.push(...(await hookIn(cwd, inner, folder)));
    }
    seen.add((await pathFrom(cwd, ["--absolute-git-dir"])) ?? cwd);
    folders.push(
      ...(await submodulesIn(cwd)).map((name) => path.join(folder, name)),
    );
    assertFew(folders);
  }
  // Those whose folder is gone, which git still finds.
  const kept = await pathFrom(top, ["--git-path", "modules"]);
  for (const gitDir of kept === null ? [] : await repositoriesIn(kept)) {
    if (!seen.has(gitDir)) {
      programs.push(
        ...programsIn(
          await readSettings(top, gitDir),
          use,
          path.relative(top, gitDir),
        ),
      );
    }
  }
  return programs;
}

function assertFew(repositories: readonly string[]) {
  if (repositories.length > MAX_REPOSITORIES) {
    throw new Error("There are too many submodules.");
  }
}

export function programsIn(
  settings: readonly Setting[],
  use: GitUse,
  folder: string,
): ProgramSetting[] {
  const own = settings.filter(({ isUsers }) => !isUsers);
  const isPartial = own.some(({ name }) => IS_PARTIAL.test(name));
  // The same as in the user's settings, as from `git lfs install --local`.
  const isUsersToo = (setting: Setting) =>
    settings.some(
      ({ isUsers, name, bytes }) =>
        isUsers && name === setting.name && bytes === setting.bytes,
    );
  return own.flatMap((setting) => {
    const { name, value, bytes } = setting;
    const hook = /^(hook\..*)\.command$/s.exec(name)?.[1];
    const isStarted =
      // Of the hooks, commands that read start only this one.
      (use === "reading" &&
        hook !== undefined &&
        settings.some(
          (other) =>
            other.name === `${hook}.event` && other.value === READING_HOOK,
        )) ||
      (STARTED[use].test(name) && !isSwitch(value)) ||
      // Git LFS reads settings in its own way.
      (use !== "pushing" && /lfs\.extension\./i.test(`${name}\n${value}`)) ||
      (isPartial &&
        ((STARTED_TO_FETCH.test(name) && value !== "") ||
          // `ext::program`, as an address.
          /^(?:remote|url)\..*::/s.test(`${name}\n${value}`)));
    return isStarted && !isUsersToo(setting)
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

/** Git may write what it learned to the index. */
const READING_HOOK = "post-index-change";

/** That hook as a file. */
async function hookIn(
  cwd: string,
  settings: readonly Setting[],
  folder = "",
): Promise<ProgramSetting[]> {
  const setFolder = settings.findLast((each) => each.name === "core.hookspath");
  // A folder without a full path is one in the project.
  if (setFolder?.isUsers && /^[/~%]/.test(setFolder.value)) {
    return [];
  }
  const file = await pathFrom(cwd, ["--git-path", `hooks/${READING_HOOK}`]);
  if (file === null) {
    return [];
  }
  try {
    await access(file, constants.X_OK);
  } catch {
    return [];
  }
  const content = (await readFile(file)).toString("latin1");
  return [
    {
      name: `the ${READING_HOOK} hook`,
      program: file,
      folder,
      digest: digestOf([folder, READING_HOOK, file, content]),
    },
  ];
}

/** Where other repositories are part of this one, and are there. */
async function submodulesIn(top: string): Promise<string[]> {
  const { argv, env } = await readOnlyGit(top, ["ls-files", "--stage", "-z"]);
  const listed = await runGit(argv, top, env);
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
    // Where nothing is checked out, git doesn't go.
    if (await exists(path.join(top, folder, ".git"))) {
      found.push(folder);
    }
  }
  return found;
}

/** The repositories that git keeps in this folder for its submodules. */
async function repositoriesIn(kept: string): Promise<string[]> {
  const found: string[] = [];
  const folders = [kept];
  for (const folder of folders) {
    if (await exists(path.join(folder, "HEAD"))) {
      found.push(folder);
      // Its own submodules.
      folders.push(path.join(folder, "modules"));
    } else {
      // A submodule's name can have slashes in it.
      const entries = await readdir(folder, { withFileTypes: true }).catch(
        () => [],
      );
      folders.push(
        ...entries
          .filter((entry) => entry.isDirectory())
          .map(({ name }) => path.join(folder, name)),
      );
    }
    assertFew(found);
  }
  return found;
}

export const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/**
 * A path that `git rev-parse` prints. Null outside a repository. By the
 * settings as they are: `readOnlyGit` would name another folder for hooks.
 */
export async function pathFrom(
  cwd: string,
  args: string[],
): Promise<string | null> {
  const shown = await runGit(["git", "rev-parse", ...args], cwd, process.env);
  return shown === null
    ? null
    : path.resolve(cwd, shown.toString("utf8").replace(/\n$/, ""));
}

/** Null if git can't do it. */
export async function runGit(
  argv: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<Buffer | null> {
  const git = outsideProgram(argv, env);
  const proc = Bun.spawn(git.argv, {
    cwd,
    env: git.env,
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stdout, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    proc.exited,
  ]);
  return exitCode === 0 ? Buffer.from(stdout) : null;
}

export const digestOf = (parts: readonly string[]) =>
  new Bun.CryptoHasher("sha256").update(JSON.stringify(parts)).digest("hex");
