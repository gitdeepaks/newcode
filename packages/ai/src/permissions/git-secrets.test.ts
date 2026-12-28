import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, cp, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createGitSecrets } from "./git-secrets";

let folder: string;
let repo: string;

beforeEach(async () => {
  folder = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-hist-")));
  repo = path.join(folder, "repo");
  await mkdir(path.join(repo, "src"), { recursive: true });
  await git("init", "-q", "-b", "main");
  await commit("a.ts");
});
afterEach(() => rm(folder, { recursive: true, force: true }));

async function git(...args: string[]) {
  const proc = Bun.spawn(
    ["git", "-c", "user.name=a", "-c", "user.email=a@b.c", ...args],
    { cwd: repo, env: withoutGitEnv(), stdout: "ignore", stderr: "pipe" },
  );
  if ((await proc.exited) !== 0) {
    throw new Error(await new Response(proc.stderr).text());
  }
}

async function commit(file: string, text = "KEY=1\n") {
  await Bun.write(path.join(repo, file), text);
  await git("add", "-f", file);
  await git("commit", "-qm", file);
}

const find = (at = repo) => createGitSecrets()(at);
const inRepo = (...files: string[]) =>
  files.map((file) => path.join(repo, file));

test("none, for a clean repository, a template or no repository", async () => {
  await commit(".env.example");
  await Bun.write(path.join(repo, ".env"), "KEY=1\n");
  expect(await find()).toEqual([]);
  expect(await find(folder)).toEqual([]);
  expect(await find(path.join(folder, "missing"))).toEqual([]);
});

test("those it tracks, also from a folder inside, and before the first commit", async () => {
  await commit("src/server.key");
  await Bun.write(path.join(repo, ".env"), "KEY=1\n");
  await git("add", "-f", ".env");
  expect(await find(path.join(repo, "src"))).toEqual(
    inRepo(".env", "src/server.key"),
  );
});

test("one that was deleted, on a branch that was merged", async () => {
  await git("switch", "-qc", "work");
  await commit(".env");
  await git("rm", "-q", ".env");
  await git("commit", "-qm", "gone");
  await git("switch", "-q", "main");
  await commit("b.ts");
  await git("merge", "-q", "--no-edit", "work");
  await git("branch", "-D", "work");
  expect(await find()).toEqual(inRepo(".env"));
});

test("one in a stash, or in a commit that was amended", async () => {
  await Bun.write(path.join(repo, "dev.pem"), "k\n");
  await git("stash", "push", "-qu");
  expect(await find()).toEqual(inRepo("dev.pem"));
  await commit(".env");
  await git("rm", "-q", "--cached", ".env");
  await git("commit", "-q", "--amend", "--allow-empty", "-m", "gone");
  expect(await find()).toEqual(inRepo(".env", "dev.pem"));
});

test("a commit made after the first look is seen", async () => {
  const look = createGitSecrets();
  expect(await look(repo)).toEqual([]);
  await commit(".env");
  expect(await look(repo)).toEqual(inRepo(".env"));
});

test("a later look only searches what is new", async () => {
  await commit(".env");
  const look = createGitSecrets();
  await look(repo);
  // As if it were too big to search again: what is known must be enough.
  await git("update-ref", "-d", "refs/heads/main");
  await rm(path.join(repo, ".git", "logs"), { recursive: true });
  await git("rm", "-q", "--cached", ".env");
  await commit("c.ts");
  expect(await look(repo)).toEqual(inRepo(".env"));
});

test("null when it takes too long", async () => {
  expect(await createGitSecrets({ timeLimitMs: 0 })(repo)).toBeNull();
});

test("a repository in a folder of a clone can't make git run something", async () => {
  // A clone brings no `.git/config`, but it can hold all files of a repository.
  const ran = path.join(folder, "ran");
  const program = path.join(folder, "program.sh");
  await Bun.write(program, `#!/bin/sh\ntouch '${ran}'\n`);
  await chmod(program, 0o755);
  await commit(".env");
  const inner = path.join(repo, "vendor/lib");
  await cp(path.join(repo, ".git"), inner, { recursive: true });
  await Bun.write(path.join(inner, "a.ts"), "KEY=2\n");
  await Bun.write(path.join(inner, ".gitattributes"), "* diff=x filter=x\n");
  await Bun.write(
    path.join(inner, "config"),
    `[core]
  repositoryformatversion = 0
  worktree = .
  fsmonitor = ${program}
  pager = ${program}
  hooksPath = ${folder}
  sshCommand = ${program}
  alternateRefsCommand = ${program}
[diff]
  external = ${program}
[diff "x"]
  textconv = ${program}
[filter "x"]
  clean = ${program}
[log]
  showSignature = true
[gpg]
  program = ${program}
`,
  );
  for (const at of [inner, path.join(inner, "refs")]) {
    expect(await find(at)).toEqual([path.join(inner, ".env")]);
  }
  expect(await Bun.file(ran).exists()).toBe(false);
});
