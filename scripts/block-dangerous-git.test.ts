import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutGitEnv } from "../packages/shared/src/git-env";

const HOOK = join(
  import.meta.dir,
  "..",
  ".claude",
  "hooks",
  "block-dangerous-git.sh",
);

/** Repositories on a feature branch and on master. */
let onBranch: string;
let onMaster: string;

beforeAll(async () => {
  onBranch = await repository("feat/x");
  onMaster = await repository("master");
});
afterAll(async () => {
  await rm(onBranch, { recursive: true, force: true });
  await rm(onMaster, { recursive: true, force: true });
});

async function repository(branch: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "newcode-hook-"));
  const made = Bun.spawnSync(["git", "init", "-q", "-b", branch, folder], {
    env: withoutGitEnv(),
  });
  expect(made.exitCode).toBe(0);
  return folder;
}

/** What the hook makes of a command that an agent wants to run. */
function judge(command: string, project = onBranch) {
  const { exitCode, stderr } = Bun.spawnSync([HOOK], {
    env: { ...withoutGitEnv(), CLAUDE_PROJECT_DIR: project },
    stdin: Buffer.from(JSON.stringify({ tool_input: { command } })),
  });
  return { exitCode, says: stderr.toString() };
}

test.each([
  // Not found before, as the end of a command had to be a space or a line's.
  "git restore .;",
  "git restore .; bun test",
  "(git restore .)",
  "git restore .&& ls",
  "git push origin master;",
  // Other ways to write the same.
  "git restore .",
  "git restore ./",
  "git restore -- .",
  'git restore "."',
  "git restore --staged .",
  "git restore --source=HEAD --staged --worktree .",
  "git restore :/",
  "git restore a.ts .",
  "git checkout .",
  "git checkout -- .",
  "git checkout -q -- .",
  "git checkout HEAD -- .",
  "git -C ../other checkout .",
  "git -c core.pager=cat restore .",
  "cd x && /usr/bin/git restore .",
  "git reset --hard",
  "git reset -q --hard HEAD~1",
  "git -C x reset --hard",
  "git clean -fd",
  "git clean -d -f",
  "git clean --force",
  "git branch -D feat/x",
  "git branch -qD feat/x",
  "git branch --delete --force feat/x",
  "git push --force",
  "git push -f origin feat/x",
  "git push origin feat/x --force-with-lease",
  "git push 2>&1 --force",
  "git push \\\n  --force",
  "git push origin +feat/x",
  "git push origin main",
  "git push origin HEAD:master",
  "git push origin HEAD:refs/heads/master",
  "ls\ngit push origin master\nls",
  "echo $(git reset --hard)",
  'bash -c "git reset --hard"',
])("blocks %j", (command) => {
  const { exitCode, says } = judge(command);
  expect(exitCode).toBe(2);
  expect(says).toContain("BLOCKED");
});

test.each([
  "ls",
  "git status",
  "git restore a.ts",
  "git restore ./a.ts",
  "git restore .github/workflows/ci.yml",
  "git checkout feat/x",
  "git switch -c feat/y origin/master",
  "git reset -q",
  "git clean -n",
  "git branch -d feat/x",
  "git branch --show-current",
  "git push -u origin feat/x",
  "git push origin fix/master-list",
  // Blocked before, for what another command in the line says.
  "git push -q -u origin feat/x; git diff origin/master master",
  "git push origin feat/x && git switch master",
  "git push origin feat/x 2>&1 | tail -1; rm -f a.txt",
])("lets %j through", (command) => {
  expect(judge(command)).toEqual({ exitCode: 0, says: "" });
});

test("a push from master is blocked, whatever it names", () => {
  expect(judge("git push", onMaster).exitCode).toBe(2);
  expect(judge("git push origin feat/x", onMaster).exitCode).toBe(2);
  expect(judge("git status", onMaster).exitCode).toBe(0);
});

test("a push with -C goes by the branch there", () => {
  expect(judge(`git -C ${onMaster} push`).exitCode).toBe(2);
  expect(judge(`git -C ${onBranch} push`, onMaster).exitCode).toBe(0);
});
