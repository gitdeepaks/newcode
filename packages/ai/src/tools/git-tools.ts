import { constants, existsSync } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { plainLine } from "../definitions/plain-line";
import { pushPrograms } from "../git/push-programs";
import {
  NO_HOOKS,
  NO_MONITOR,
  PLAIN_NAMES,
  withoutHooksInSettings,
} from "../git/read-only-git";
import { redirectedFile } from "../git/redirected-files";
import {
  type ProgramSetting,
  repositoryPrograms,
} from "../git/repository-programs";
import { shellEnv } from "../permissions/shell-env";
import { outsideProgram } from "../processes/outside-program";
import type { Sandbox } from "../sandbox/sandbox";
import { isSecretFile } from "../sandbox/secret-files";
import { resolveWithinWorkspace } from "../workspace";
import type { ToolOptions } from "./definition";
import { displayPath } from "./edit-tools";
import { writeFresh } from "./fresh-file";
import {
  type GitCommitInput,
  type GitPushInput,
  type GitRunOutput,
  gitCommitInput,
  gitPushInput,
} from "./specs";

/**
 * `git_commit` and `git_push` (ADR-0017): git with arguments that are known,
 * run outside the sandbox so that signing and SSH work as the user set them
 * up. The project's hooks can be changed by the agent, so they run inside the
 * sandbox first, and git itself runs with none.
 */

/** Hooks get as long as Checks; a push can take a while to send. */
const TIMEOUT_MS = 10 * 60_000;
const OUTPUT_MAX_BYTES = 64 * 1024;
const NO_COMMIT = "0".repeat(40);

/**
 * The command a call to a git tool stands for, so that the permission rules
 * judge it as that command. Null for another tool, or input the tool refuses.
 */
export function commandOfGitTool(tool: string, input: unknown): string | null {
  if (tool === "git_commit") {
    const parsed = gitCommitInput.safeParse(input);
    if (!parsed.success) {
      return null;
    }
    const { message, files, all } = parsed.data;
    const commit = ["git", "commit", ...(all ? ["-a"] : []), "-m", message];
    return files === undefined
      ? quoteAll(commit)
      : `${quoteAll(["git", "add", "--", ...files])} && ${quoteAll(commit)}`;
  }
  if (tool === "git_push") {
    const parsed = gitPushInput.safeParse(input);
    if (!parsed.success) {
      return null;
    }
    const { remote, branch, setUpstream } = parsed.data;
    return quoteAll([
      "git",
      "push",
      ...(setUpstream ? ["-u"] : []),
      remote,
      branch,
    ]);
  }
  return null;
}

/** What to tell the model when `git commit` or `git push` failed in bash. */
export function gitToolNote(command: string): string | null {
  const used = /\bgit\b[^;&|\n]*?\b(commit|push)\b/.exec(command)?.[1];
  if (used === undefined) {
    return null;
  }
  return `newcode: in its sandbox, git can't sign commits or use your SSH key. ${used === "commit" ? "Commit with the git_commit tool" : "Push with the git_push tool"} instead: it runs git outside the sandbox, and the project's hooks inside it.`;
}

export async function gitCommit(
  workspaceRoot: string,
  input: GitCommitInput,
  { passEnv = [], sandbox, programs }: ToolOptions = {},
): Promise<GitRunOutput> {
  const files = (input.files ?? []).map((file) =>
    resolveWithinWorkspace(workspaceRoot, file),
  );
  const git = startGit(workspaceRoot, passEnv, sandbox);
  const log = new Output();
  const redirected = await git.whyNotSafe(["HEAD"]);
  if (redirected !== null) {
    return log.failed(redirected);
  }

  // Git runs outside the sandbox, so it could commit, and `git_push` publish,
  // what the sandbox hides. It stages none of those, and commits none.
  const staged = await refuseHidden(git);
  if (staged !== null) {
    return log.failed(staged);
  }
  // As they are named: `[id].tsx` is a file, not a pattern.
  const pathspecs = files.map((file) => `:(literal)${file}`);
  for (const [n, file] of (input.files ?? []).entries()) {
    const why = await git.whyNotStaged(files[n] ?? file, file);
    if (why !== null) {
      return log.failed(`${why} Nothing was committed.`);
    }
  }
  const toStage = [
    ...(files.length > 0
      ? await git.files(
          ["--modified", "--others", "--exclude-standard"],
          pathspecs,
        )
      : []),
    ...(input.all ? await git.files(["--modified"], [":/"]) : []),
  ];
  const left = [...new Set(await git.secretsOf(toStage))];
  if (left.length > 0) {
    log.note(
      `Left out ${left.join(", ")}: newcode's sandbox hides ${left.length === 1 ? "it" : "them"}, as ${left.length === 1 ? "it" : "they"} may hold a secret. If ${left.length === 1 ? "it belongs" : "they belong"} in the commit, tell the user, who can commit ${left.length === 1 ? "it" : "them"} themselves.`,
    );
  }
  const stage = [...new Set(toStage)].filter((file) => !left.includes(file));
  if (stage.length > 0 && !log.add(await git.stage(stage))) {
    return log.failed();
  }
  // Another may have taken a file's place before git read it.
  const stagedNow = await refuseHidden(git);
  if (stagedNow !== null) {
    return log.failed(stagedNow);
  }
  if (sandbox?.isOn !== true) {
    // No sandbox: git runs the hooks itself, as in a terminal.
    if (!log.add(await git.outside(["commit", "-m", input.message]))) {
      return log.failed();
    }
    return log.committed(await git.head());
  }

  const gitDir = await git.gitDir();
  if (gitDir === null) {
    return log.failed("Not a git repository.");
  }
  // Where git keeps the message too; the hooks may change it.
  const messageFile = path.join(gitDir, "COMMIT_EDITMSG");
  const unsafe = await whyNotWritten(messageFile, `${input.message}\n`);
  if (unsafe !== null) {
    return log.failed(unsafe);
  }
  const steps = [
    ["pre-commit"],
    ["prepare-commit-msg", "--", messageFile, "message"],
    ["commit-msg", "--", messageFile],
  ];
  for (const step of steps) {
    if (!log.add(await git.hook(step))) {
      return log.failed();
    }
  }
  // A hook may have staged more.
  const stagedByHook = await refuseHidden(git);
  if (stagedByHook !== null) {
    return log.failed(stagedByHook);
  }
  const message = await readOwnFile(messageFile);
  if (message === null) {
    return log.failed("The commit message file was replaced; not committed.");
  }
  // Git would describe everything that isn't staged instead, for which it
  // goes into submodules.
  if (!(await git.hasSomethingToCommit(gitDir))) {
    return log.failed(
      "Nothing is staged, so there is nothing to commit. Name the files to commit, or set `all`.",
    );
  }
  // Git writes the message there again, and a hook could have left a link.
  const stillUnsafe =
    (await git.whyNotSafe(["HEAD"])) ??
    (await whyNotWritten(messageFile, message));
  if (stillUnsafe !== null) {
    return log.failed(stillUnsafe);
  }
  const startsMore = await whyProgramsAreNew(
    () => repositoryPrograms(workspaceRoot, "committing", ONLY_HERE),
    programs,
  );
  if (startsMore !== null) {
    return log.failed(`Not committed: ${startsMore}`);
  }
  if (!log.add(await git.outside(["commit", "-m", message]))) {
    return log.failed();
  }
  // As in git, a post-commit hook can't undo the commit.
  log.add(await git.hook(["post-commit"]));
  return log.committed(await git.head());
}

export async function gitPush(
  workspaceRoot: string,
  input: GitPushInput,
  { passEnv = [], sandbox, programs }: ToolOptions = {},
): Promise<GitRunOutput> {
  const git = startGit(workspaceRoot, passEnv, sandbox);
  const log = new Output();
  const { remote, branch } = input;

  const remotes = await git.outside(["remote"]);
  if (!remotes.output.split("\n").includes(remote)) {
    return log.failed(`There is no remote named "${remote}".`);
  }
  const local = await git.commitOf(`refs/heads/${branch}`);
  if (local === null) {
    return log.failed(`There is no local branch named "${branch}".`);
  }
  const ref = `refs/heads/${branch}`;
  // A refspec without `+` never forces.
  const push = [
    "push",
    // A submodule has settings of its own, which commands can write.
    ...(sandbox?.isOn && (await git.pushesSubmodules())
      ? ["--recurse-submodules=check"]
      : []),
    ...(input.setUpstream ? ["--set-upstream"] : []),
    remote,
    `${ref}:${ref}`,
  ];
  if (sandbox?.isOn !== true) {
    return log.add(await git.outside(push)) ? log.done() : log.failed();
  }

  const url = await git.outside(["remote", "get-url", "--push", remote]);
  if (!log.add(url)) {
    return log.failed();
  }
  const tracking = `refs/remotes/${remote}/${branch}`;
  const theirs = (await git.commitOf(tracking)) ?? NO_COMMIT;
  // Commands can write to the temporary folder, so in one that is new.
  const folder = await mkdtemp(path.join(tmpdir(), "newcode-pre-push-"));
  try {
    const stdin = path.join(folder, "stdin");
    await writeFresh(stdin, `${ref} ${local} ${ref} ${theirs}\n`);
    const hook = await git.hook([
      `--to-stdin=${stdin}`,
      "pre-push",
      "--",
      remote,
      url.output.trim(),
    ]);
    if (!log.add(hook)) {
      return log.failed();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  const redirected = await git.whyNotSafe([tracking]);
  if (redirected !== null) {
    return log.failed(redirected);
  }
  // Last: the hook, or another command, may have changed the settings.
  const startsMore = await whyProgramsAreNew(
    () => pushPrograms(workspaceRoot, remote),
    programs,
  );
  if (startsMore !== null) {
    return log.failed(`Not pushed: ${startsMore}`);
  }
  return log.add(await git.outside(push)) ? log.done() : log.failed();
}

/** As the permissions look for a commit in the sandbox. */
const ONLY_HERE = { withSubmodules: false };

/**
 * Why git must not start now: since the user was asked, the project's settings
 * came to name another program. Null when all of them are known.
 */
async function whyProgramsAreNew(
  find: () => Promise<ProgramSetting[]>,
  known: readonly string[] | null | undefined,
): Promise<string | null> {
  if (known === undefined || known === null) {
    return null;
  }
  let added: ProgramSetting[];
  try {
    added = (await find()).filter(({ digest }) => !known.includes(digest));
  } catch {
    return "this project's git settings can't be read any more, so newcode can't tell which programs git would start. Tell the user.";
  }
  const [first] = added;
  return first === undefined
    ? null
    : `while this ran, the project's git settings changed, and git would now start \`${plainLine(first.program)}\` outside newcode's sandbox (${plainLine(first.name)}). Tell the user what changed. If they want it, try again: then they are asked.`;
}

/** Writes the message for the hooks; why not to commit, if it can't. */
async function whyNotWritten(
  messageFile: string,
  message: string,
): Promise<string | null> {
  try {
    await writeFresh(messageFile, message);
    return null;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return `Not committed: newcode can't make the file for the commit message, ${messageFile}, as a new one (${why}). Tell the user, who can look at what is there and remove it.`;
  }
}

/** Why not to commit, when a file the sandbox hides is staged. */
async function refuseHidden(
  git: ReturnType<typeof startGit>,
): Promise<string | null> {
  const hidden = await git.secretsOf(await git.staged());
  if (hidden.length === 0) {
    return null;
  }
  const names = hidden.join(", ");
  return `Not committed: ${names} ${hidden.length === 1 ? "is" : "are"} staged, and newcode's sandbox hides ${hidden.length === 1 ? "it" : "them"}, as ${hidden.length === 1 ? "it" : "they"} may hold a secret. Ask the user what to do about ${names}: they can unstage ${hidden.length === 1 ? "it" : "them"} with \`git restore --staged\`, or commit ${hidden.length === 1 ? "it" : "them"} themselves. Don't unstage or commit ${hidden.length === 1 ? "it" : "them"} another way.`;
}

/**
 * A file the sandbox could change, read without following a link: a hook
 * could have put one there to a secret that git, outside, would read. A hard
 * link to a secret the sandbox refuses itself. Null if it isn't a plain file.
 */
async function readOwnFile(file: string): Promise<string | null> {
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      return (await handle.stat()).isFile()
        ? await handle.readFile("utf8")
        : null;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

type Ran = { ok: boolean; output: string; stdout: string };

/** Names that git printed with `-z`. */
function names(stdout: string): string[] {
  return stdout.split("\0").filter((name) => name !== "");
}

function startGit(
  workspaceRoot: string,
  passEnv: readonly string[],
  sandbox: Sandbox | undefined,
) {
  let top: string | undefined;
  // Git never waits for a password nobody can type.
  const env = { ...shellEnv(passEnv), GIT_TERMINAL_PROMPT: "0" };

  /**
   * Git's own start, by its full path. Without a sandbox it runs the hooks
   * itself, and those need the PATH as it is, with the project's `.venv/bin`.
   */
  function startOf(argv: string[]): ReturnType<typeof outsideProgram> {
    const started = outsideProgram(argv, env);
    return sandbox?.isOn ? started : { argv: started.argv, env };
  }

  // With a sandbox, hooks run inside it, through `hook`: other git commands
  // than `commit` and `push` have hooks too.
  async function outside(args: string[]): Promise<Ran> {
    const noHooks = sandbox?.isOn
      ? [...NO_HOOKS, ...(await withoutHooksInSettings(workspaceRoot))]
      : [];
    const git = startOf([
      "git",
      ...NO_MONITOR,
      ...PLAIN_NAMES,
      ...noHooks,
      ...args,
    ]);
    return run(git.argv, git.env, workspaceRoot);
  }

  async function topLevel(): Promise<string | null> {
    if (top === undefined) {
      const ran = await outside(["rev-parse", "--show-toplevel"]);
      if (!ran.ok) {
        return null;
      }
      top = ran.stdout.replace(/\n$/, "");
    }
    return top;
  }

  return {
    outside,
    /** A hook of the project's, in the sandbox. Ok when there is none. */
    async hook(args: string[]): Promise<Ran> {
      const argv = ["git", "hook", "run", "--ignore-missing", ...args];
      const wrapped = sandbox?.isOn
        ? await sandbox.wrap(argv, env)
        : startOf(argv);
      return run(wrapped.argv, wrapped.env, workspaceRoot);
    },
    /** Whether the settings say that a push takes the submodules along. */
    async pushesSubmodules(): Promise<boolean> {
      const values = await Promise.all(
        ["push.recurseSubmodules", "submodule.recurse"].map((name) =>
          outside(["config", "--get", name]),
        ),
      );
      return values.some(
        ({ ok, output }) =>
          ok && !/^(?:no|false|off|0|check)$/i.test(output.trim()),
      );
    },
    async gitDir(): Promise<string | null> {
      const ran = await outside(["rev-parse", "--absolute-git-dir"]);
      return ran.ok ? ran.output.trim() : null;
    },
    /** Why git must not change these refs outside the sandbox, or null. */
    async whyNotSafe(refs: string[]): Promise<string | null> {
      if (sandbox?.isOn !== true) {
        return null;
      }
      const link = await redirectedFile(
        workspaceRoot,
        async (args) => {
          const ran = await outside(args);
          return ran.ok ? ran.stdout.replace(/\n$/, "") : null;
        },
        refs,
      );
      return link === null
        ? null
        : `Stopped: ${displayPath(workspaceRoot, link)} is a link, or has a second name, so git would write to another file there, outside newcode's sandbox. Git doesn't make such links. Tell the user, who can look where it leads and remove it.`;
    },
    async commitOf(ref: string): Promise<string | null> {
      const ran = await outside(["rev-parse", "--verify", "--quiet", ref]);
      return ran.ok ? ran.output.trim() : null;
    },
    /**
     * Files git would stage for these pathspecs, from the repository's root:
     * changed and, with `--others`, new ones.
     */
    async files(which: string[], pathspecs: string[]): Promise<string[]> {
      const ran = await outside([
        "ls-files",
        "-z",
        "--full-name",
        ...which,
        "--",
        ...pathspecs,
      ]);
      return ran.ok ? names(ran.stdout) : [];
    },
    /** Why git can't commit a file or folder at all, or null. */
    async whyNotStaged(file: string, shown: string): Promise<string | null> {
      const literal = `:(literal)${file}`;
      const [known, deleted] = await Promise.all([
        outside([
          ...["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
          ...["--", literal],
        ]),
        outside(["diff", "--cached", "--name-only", "-z", "--", literal]),
      ]);
      if (!known.ok || known.stdout !== "" || deleted.stdout !== "") {
        // Not a repository: the next step says so.
        return null;
      }
      const isIgnored = await outside(["check-ignore", "--quiet", "--", file]);
      if (isIgnored.ok) {
        return `${shown} is ignored by the project's .gitignore.`;
      }
      return existsSync(file)
        ? `${shown} is an empty folder, which git can't commit.`
        : `${shown} doesn't exist, and git doesn't know it.`;
    },
    /**
     * Those that the sandbox hides, by their name or by the mark on what is
     * there now. Named from the repository's root.
     */
    async secretsOf(files: string[]): Promise<string[]> {
      const root = await topLevel();
      return files.filter((file) =>
        isSecretFile(root === null ? file : path.join(root, file)),
      );
    },
    /** Stages files named from the repository's root, as they are. */
    async stage(files: string[]): Promise<Ran> {
      const root = await topLevel();
      if (root === null) {
        return outside(["rev-parse", "--show-toplevel"]);
      }
      return outside([
        "--literal-pathspecs",
        "add",
        "--",
        ...files.map((file) => path.join(root, file)),
      ]);
    },
    /** What is staged, but deletions: they show nothing of a file. */
    async staged(): Promise<string[]> {
      const ran = await outside([
        "diff",
        "--cached",
        "--name-only",
        "--no-renames",
        "--diff-filter=d",
        "-z",
      ]);
      return ran.ok ? names(ran.stdout) : [];
    },
    /** Something staged, or a merge, which may change nothing. */
    async hasSomethingToCommit(gitDir: string): Promise<boolean> {
      // As git does: a tag can have that name too.
      const isMerge = existsSync(path.join(gitDir, "MERGE_HEAD"));
      const isSame = await outside([
        "diff",
        "--cached",
        "--quiet",
        "--ignore-submodules=dirty",
        "--no-ext-diff",
      ]);
      return isMerge || !isSame.ok;
    },
    async head(): Promise<string | null> {
      const ran = await outside(["rev-parse", "HEAD"]);
      return ran.ok ? ran.output.trim() : null;
    },
  };
}

async function run(
  argv: string[],
  env: Record<string, string | undefined>,
  cwd: string,
): Promise<Ran> {
  const proc = Bun.spawn(argv, {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill("SIGKILL"), TIMEOUT_MS);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return {
      ok: exitCode === 0,
      output: [stdout, stderr].filter((text) => text !== "").join("\n"),
      stdout,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** What git and the hooks printed, for the model. */
class Output {
  private readonly parts: string[] = [];

  /** Something newcode says, kept with the rest. */
  note(text: string): void {
    this.parts.push(text);
  }

  /** Keeps what a step printed; whether it went well. */
  add(ran: Ran): boolean {
    if (ran.output.trim() !== "") {
      this.parts.push(ran.output.trimEnd());
    }
    return ran.ok;
  }

  failed(why?: string): GitRunOutput {
    return this.result(false, null, why);
  }

  done(): GitRunOutput {
    return this.result(true, null);
  }

  committed(commit: string | null): GitRunOutput {
    return this.result(true, commit);
  }

  private result(
    done: boolean,
    commit: string | null,
    why?: string,
  ): GitRunOutput {
    const text = [...this.parts, ...(why === undefined ? [] : [why])].join(
      "\n",
    );
    const bytes = Buffer.from(text, "utf8");
    return bytes.byteLength <= OUTPUT_MAX_BYTES
      ? { done, commit, output: text, truncated: false }
      : {
          done,
          commit,
          output: bytes.subarray(0, OUTPUT_MAX_BYTES).toString("utf8"),
          truncated: true,
        };
  }
}

/** Quotes words for a shell, so the rules read them as one command. */
function quoteAll(words: string[]): string {
  return words.map(quote).join(" ");
}

function quote(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word)
    ? word
    : `'${word.replaceAll("'", `'\\''`)}'`;
}
