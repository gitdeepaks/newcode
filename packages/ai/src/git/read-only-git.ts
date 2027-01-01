import { outsideProgram } from "../processes/outside-program";
/**
 * For the git commands that newcode runs by itself, outside the sandbox and
 * without a question: whatever the repository's own settings say, git does
 * what it was asked to and no more (ADR-0017).
 */

/** Only there to make git faster. */
export const NO_MONITOR = ["-c", "core.fsmonitor=false"];
/** Git looks for its hooks in a folder that can't exist. */
export const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

/**
 * The same for the hooks in the settings, which `NO_HOOKS` doesn't turn off.
 * Git has them since 2.54. Read again for each command, as they can change.
 */
export async function withoutHooksInSettings(cwd: string): Promise<string[]> {
  const names = (await readSettings(cwd)).flatMap(
    ({ name }) => /^(hook\..+)\.[^.]+$/s.exec(name)?.[1] ?? [],
  );
  return [...new Set(names)].flatMap((name) => {
    assertCanBePassed("hook", name);
    return ["-c", `${name}.enabled=false`];
  });
}

/** `-c` takes no other names. */
function assertCanBePassed(kind: "filter" | "hook", name: string) {
  if (!/^[ -<>-~]+$/.test(name)) {
    throw new Error(
      `The repository's settings have a ${kind} with a name that newcode can't pass on to git.`,
    );
  }
}

/** Git writes names as they are, not "\\340\\244" for a letter. */
export const PLAIN_NAMES = ["-c", "core.quotePath=false"];

/** For every command. One that compares files needs `readOnlyGit`. */
export const QUIET_GIT = {
  args: [
    ...NO_MONITOR,
    ...NO_HOOKS,
    ...PLAIN_NAMES,
    "-c",
    "log.showSignature=false",
  ],
  /** What a repository is missing isn't fetched. */
  env: {
    GIT_NO_LAZY_FETCH: "1",
    // The same for git before 2.45, which doesn't know the other.
    GIT_ALLOW_PROTOCOL: "none",
    // Git may still write what it learned to the index. That would get in the
    // way of a commit at the same moment, and start a hook.
    GIT_OPTIONAL_LOCKS: "0",
  },
};

/** A git command that only reads, with the options that keep it so. */
export async function readOnlyGit(
  cwd: string,
  [command, ...args]: readonly [
    "branch" | "diff" | "ls-files" | "rev-parse" | "status",
    ...string[],
  ],
): Promise<ReturnType<typeof outsideProgram>> {
  const comparesFiles = command === "status" || command === "diff";
  return outsideProgram(
    [
      "git",
      ...QUIET_GIT.args,
      ...(comparesFiles ? await withoutItsFilters(cwd) : []),
      // `git diff` has its own switch for not writing the index.
      ...(command === "diff" ? ["-c", "diff.autoRefreshIndex=false"] : []),
      command,
      // In a submodule, git goes by the settings there: only its commit is
      // looked at.
      ...(comparesFiles ? ["--ignore-submodules=dirty"] : []),
      ...(command === "diff" ? ["--no-ext-diff", "--no-textconv"] : []),
      ...args,
    ],
    { ...process.env, ...QUIET_GIT.env },
  );
}

/**
 * Options that turn off the filters in the repository's settings, which files
 * go through before git compares them. Those in the user's own settings still
 * run, such as Git LFS: without them, files look changed that aren't.
 */
async function withoutItsFilters(cwd: string): Promise<string[]> {
  const settings = await readSettings(cwd);
  const usersOwn = new Map(
    settings
      .filter(({ isUsers }) => isUsers)
      .map(({ name, value }) => [name, value]),
  );
  const programs = new Map<string, string>();
  for (const { name, value, isUsers } of settings) {
    if (isUsers) {
      continue;
    }
    // Git LFS reads settings in its own way: when in doubt, it is off.
    if (/lfs\.extension\./i.test(`${name}\n${value}`)) {
      programs.set("filter.lfs.clean", "");
      programs.set("filter.lfs.process", "");
    }
    if (/^filter\..*\.(?:clean|process)$/s.test(name) && !programs.has(name)) {
      assertCanBePassed("filter", name);
      programs.set(name, usersOwn.get(name) ?? "");
    }
  }
  return [...programs].flatMap(([name, value]) => [
    "-c",
    `${name}=${value}`,
    // Otherwise git stops where a filter is off.
    "-c",
    `${name.slice(0, name.lastIndexOf("."))}.required=false`,
  ]);
}

export type Setting = {
  /** Bytes that aren't ASCII are kept apart, as Latin-1. */
  name: string;
  value: string;
  /** The value as it is written, as Latin-1. */
  bytes: string;
  /** From the user's or the computer's settings, not the repository's. */
  isUsers: boolean;
};

/** All of git's settings here; of two by one name, the later one counts. */
export async function readSettings(
  cwd: string,
  /** Of this repository, instead of the one that `cwd` is in. */
  gitDir?: string,
): Promise<Setting[]> {
  // The folder that it names for its files may be gone.
  const of =
    gitDir === undefined ? [] : [`--git-dir=${gitDir}`, `--work-tree=${cwd}`];
  const { argv, env } = outsideProgram(
    ["git", ...of, "config", "--list", "--show-scope", "-z"],
    { ...process.env, LC_ALL: "C" },
  );
  const proc = Bun.spawn(argv, { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `git exited with code ${exitCode}`);
  }
  const fields = Buffer.from(stdout).toString("latin1").split("\0");
  const settings: Setting[] = [];
  while (fields.length > 1) {
    const [scope = "", setting = ""] = fields.splice(0, 2);
    const end = setting.indexOf("\n");
    // Without a value it means true.
    const bytes = end === -1 ? "true" : setting.slice(end + 1);
    settings.push({
      name: end === -1 ? setting : setting.slice(0, end),
      value: Buffer.from(bytes, "latin1").toString("utf8"),
      bytes,
      isUsers: /^(?:system|global|command)$/.test(scope),
    });
  }
  return settings;
}
