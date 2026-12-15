import { constants } from "node:fs";
import { open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { shellEnv } from "../permissions/shell-env";
import type { Sandbox } from "../sandbox/sandbox";
import { resolveWithinWorkspace } from "../workspace";
import type { ToolOptions } from "./definition";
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
/** git looks for its hooks in a folder that can't exist. */
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];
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
  { passEnv = [], sandbox }: ToolOptions = {},
): Promise<GitRunOutput> {
  const files = (input.files ?? []).map((file) =>
    resolveWithinWorkspace(workspaceRoot, file),
  );
  const git = startGit(workspaceRoot, passEnv, sandbox);
  const log = new Output();

  if (
    files.length > 0 &&
    !log.add(await git.outside(["add", "--", ...files]))
  ) {
    return log.failed();
  }
  if (input.all && !log.add(await git.outside(["add", "-u"]))) {
    return log.failed();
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
  await writeFile(messageFile, `${input.message}\n`);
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
  const message = await readOwnFile(messageFile);
  if (message === null) {
    return log.failed("The commit message file was replaced; not committed.");
  }
  if (!log.add(await git.outside([...NO_HOOKS, "commit", "-m", message]))) {
    return log.failed();
  }
  // As in git, a post-commit hook can't undo the commit.
  log.add(await git.hook(["post-commit"]));
  return log.committed(await git.head());
}

export async function gitPush(
  workspaceRoot: string,
  input: GitPushInput,
  { passEnv = [], sandbox }: ToolOptions = {},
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
  const theirs =
    (await git.commitOf(`refs/remotes/${remote}/${branch}`)) ?? NO_COMMIT;
  const stdin = path.join(
    tmpdir(),
    `newcode-pre-push-${process.pid}-${Date.now()}`,
  );
  await writeFile(stdin, `${ref} ${local} ${ref} ${theirs}\n`);
  try {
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
    await rm(stdin, { force: true });
  }
  return log.add(await git.outside([...NO_HOOKS, ...push]))
    ? log.done()
    : log.failed();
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

type Ran = { ok: boolean; output: string };

function startGit(
  workspaceRoot: string,
  passEnv: readonly string[],
  sandbox: Sandbox | undefined,
) {
  // Git never waits for a password nobody can type.
  const env = { ...shellEnv(passEnv), GIT_TERMINAL_PROMPT: "0" };

  function outside(args: string[]): Promise<Ran> {
    return run(["git", ...args], env, workspaceRoot);
  }

  return {
    outside,
    /** A hook of the project's, in the sandbox. Ok when there is none. */
    hook(args: string[]): Promise<Ran> {
      const argv = ["git", "hook", "run", "--ignore-missing", ...args];
      const wrapped = sandbox?.isOn ? sandbox.wrap(argv, env) : { argv, env };
      return run(wrapped.argv, wrapped.env, workspaceRoot);
    },
    async gitDir(): Promise<string | null> {
      const ran = await outside(["rev-parse", "--absolute-git-dir"]);
      return ran.ok ? ran.output.trim() : null;
    },
    async commitOf(ref: string): Promise<string | null> {
      const ran = await outside(["rev-parse", "--verify", "--quiet", ref]);
      return ran.ok ? ran.output.trim() : null;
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
    };
  } finally {
    clearTimeout(timer);
  }
}

/** What git and the hooks printed, for the model. */
class Output {
  private readonly parts: string[] = [];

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
