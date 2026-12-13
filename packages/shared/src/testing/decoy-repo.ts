import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutGitEnv } from "../git-env";

/**
 * A throwaway repo standing in for the one a hook runs in. `hookEnv` is the
 * environment git would give that hook, for a child process to start with;
 * `state` is everything a stray git command could change.
 */
export async function createDecoyRepo() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "newcode-decoy-")));

  async function git(...args: string[]): Promise<string> {
    const proc = Bun.spawn(
      [
        "git",
        "-c",
        "user.name=decoy",
        "-c",
        "user.email=decoy@newcode.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: dir, env: withoutGitEnv(), stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
    }
    return stdout;
  }

  await git("init", "-q", "-b", "main");
  await writeFile(join(dir, "precious.txt"), "keep me");
  await git("add", "-A");
  await git("commit", "-q", "-m", "decoy");

  const gitDir = join(dir, ".git");
  return {
    hookEnv: {
      ...withoutGitEnv(),
      GIT_DIR: gitDir,
      GIT_INDEX_FILE: join(gitDir, "index"),
      GIT_WORK_TREE: dir,
    },
    async state() {
      return {
        head: await git("rev-parse", "HEAD"),
        index: await git("ls-files", "--stage"),
        config: await Bun.file(join(gitDir, "config")).text(),
      };
    },
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}
