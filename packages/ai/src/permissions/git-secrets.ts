import path from "node:path";
import { QUIET_GIT } from "../git/read-only-git";
import {
  outsideProgram,
  UnsafeProgramError,
} from "../processes/outside-program";
import { isHiddenFile } from "../sandbox/hidden-files";

/** For the first look at a repository. The later ones only see what is new. */
const TIME_LIMIT_MS = 10_000;

/** What is known of one repository. */
type Seen = {
  /** The commits that its branches, tags and stashes were at. */
  tips: string[];
  files: Set<string>;
};

/**
 * Finds the files in git, by their names, that may hold a secret: those it
 * tracks, and those in any commit that a branch, a tag, a stash or the reflog
 * leads to. Git keeps them in files that the sandbox can't tell apart
 * (ADR-0016), so a command can print them after they were deleted.
 *
 * Gives their absolute paths, none outside a repository, and null when it
 * takes too long or can't be asked. Remembers what it has seen, so make one for a Session.
 */
export function createGitSecrets({
  timeLimitMs = TIME_LIMIT_MS,
}: {
  timeLimitMs?: number;
} = {}): (folder: string) => Promise<string[] | null> {
  const repositories = new Map<string, Seen>();
  const tooLong = new Set<string>();

  return async function secretsIn(folder) {
    try {
      return await lookIn(folder);
    } catch (error) {
      if (error instanceof UnsafeProgramError) {
        // The command itself finds that git: then nobody looked.
        return null;
      }
      throw error;
    }
  };

  async function lookIn(folder: string): Promise<string[] | null> {
    const top = await run(folder, ["rev-parse", "--show-toplevel"]);
    // A bare repository, or the inside of `.git`, has no files of its own.
    const found = top.ok
      ? top
      : await run(folder, ["rev-parse", "--absolute-git-dir"]);
    if (!found.ok) {
      return [];
    }
    const root = found.output.replace(/\n$/, "");
    if (tooLong.has(root)) {
      return null;
    }
    const [index, tips] = await Promise.all([
      run(root, ["ls-files", "-z"]),
      run(root, ["rev-list", "--no-walk", "--all", "--reflog"]),
    ]);
    const known = repositories.get(root) ?? { tips: [], files: new Set() };
    // Without the tips it knows: one may be gone since, and then git refuses.
    const history =
      (await searchHistory(root, known.tips, timeLimitMs)) ??
      (await searchHistory(root, [], timeLimitMs));
    if (history === null) {
      tooLong.add(root);
      return null;
    }
    for (const file of history) {
      known.files.add(file);
    }
    repositories.set(root, {
      tips: tips.output.split("\n").filter(Boolean),
      files: known.files,
    });
    return [...new Set([...known.files, ...secretsAmong(index.output)])]
      .sort()
      .map((file) => path.join(root, file));
  }
}

/**
 * The names of all files in the history: git takes three times as long to
 * look for some. Null when it failed or took too long.
 */
async function searchHistory(
  root: string,
  known: readonly string[],
  timeLimitMs: number,
): Promise<string[] | null> {
  const ran = await run(
    root,
    [
      "log",
      "--all",
      "--reflog",
      "--stdin",
      // Also a file that only a merge added.
      "-c",
      "--root",
      "--no-renames",
      "--no-ext-diff",
      "--name-only",
      "--format=",
      "-z",
    ],
    { timeLimitMs, input: known.map((commit) => `^${commit}\n`).join("") },
  );
  return ran.ok ? secretsAmong(ran.output) : null;
}

/** Between commits git also puts a line end. */
const secretsAmong = (names: string) => [
  ...new Set(
    names
      .split("\0")
      .map((name) => name.replace(/^\n+/, ""))
      .filter((name) => name !== "" && isHiddenFile(name)),
  ),
];

/**
 * Only for git commands that read. This runs outside the sandbox, in folders
 * that a command names, so by no settings of a repository's that start
 * programs.
 */
async function run(
  cwd: string,
  args: string[],
  { timeLimitMs, input = "" }: { timeLimitMs?: number; input?: string } = {},
): Promise<{ ok: boolean; output: string }> {
  if (timeLimitMs !== undefined && timeLimitMs <= 0) {
    return { ok: false, output: "" };
  }
  try {
    const { argv, env } = outsideProgram(["git", ...QUIET_GIT.args, ...args], {
      ...process.env,
      ...QUIET_GIT.env,
    });
    const proc = Bun.spawn(argv, {
      cwd,
      env,
      stdin: new Blob([input]),
      stdout: "pipe",
      stderr: "ignore",
      ...(timeLimitMs === undefined ? {} : { timeout: timeLimitMs }),
    });
    const [output, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    return { ok: exitCode === 0, output };
  } catch (error) {
    if (error instanceof UnsafeProgramError) {
      throw error;
    }
    // No git, or no such folder.
    return { ok: false, output: "" };
  }
}
