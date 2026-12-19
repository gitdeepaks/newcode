import { cp, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import type { EvalTask } from "./task";

/**
 * Copies a task's fixture into a fresh temp dir and commits it to a new git
 * repo, so the agent's git tools see a clean tree like a real project. A task
 * with `remote` also gets `origin`, a bare repository next to the work dir.
 */
export async function prepareWorkdir(task: EvalTask): Promise<string> {
  // The real path, as the CLI's workspace root is: file tools refuse others.
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), `newcode-eval-${task.id}-`)),
  );
  await cp(task.fixtureDir, dir, { recursive: true });
  await git(dir, ["init", "-q", "-b", "main"]);
  // The agent commits here too, with git as it finds it.
  for (const [name, value] of Object.entries(GIT_SETTINGS)) {
    await git(dir, ["config", name, value]);
  }
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-q", "-m", "fixture"]);
  if (task.remote) {
    const remote = remoteOf(dir);
    await git(dir, ["init", "-q", "--bare", "-b", "main", remote]);
    await git(dir, ["remote", "add", "origin", remote]);
    await git(dir, ["push", "-q", "-u", "origin", "main"]);
  }
  return dir;
}

/** Where a work dir's `origin` is, when its task has one. */
export function remoteOf(dir: string): string {
  return `${dir}-origin.git`;
}

export async function removeWorkdir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await rm(remoteOf(dir), { recursive: true, force: true });
}

// The user's global git config may sign commits or install hooks; neither
// belongs in a throwaway fixture repo.
const GIT_SETTINGS = {
  "user.name": "newcode-eval",
  "user.email": "eval@newcode.invalid",
  "commit.gpgsign": "false",
  "core.hooksPath": "/dev/null",
};
const GIT_OVERRIDES = Object.entries(GIT_SETTINGS).flatMap(([name, value]) => [
  "-c",
  `${name}=${value}`,
]);

async function git(cwd: string, args: string[]): Promise<void> {
  const proc = Bun.spawn({
    cmd: ["git", ...GIT_OVERRIDES, ...args],
    cwd,
    env: withoutGitEnv(),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${stderr}`);
  }
}
