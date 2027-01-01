import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createSandbox, type Sandbox } from "../sandbox/sandbox";
import { SECRET_MARK } from "../sandbox/secret-marks";
import { bash } from "./bash";
import { commandOfGitTool, gitCommit, gitPush } from "./git-tools";
import { gitDiff, gitStatus } from "./runners";

const isMac = process.platform === "darwin";

let base: string;
let home: string;
const saved = {
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
};

beforeAll(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-git-")));
  home = path.join(base, "home");
  await mkdir(path.join(home, ".ssh"), { recursive: true });
  await mkdir(path.join(base, "t"));
  // Git and the tools read the user's own git config from HOME: not here.
  process.env.HOME = home;
  process.env.TMPDIR = path.join(base, "t");
  delete process.env.XDG_CONFIG_HOME;
});
afterAll(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
  await rm(base, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    env: { ...withoutGitEnv(), HOME: home },
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

let repos = 0;

/** A repository with one commit, and a bare remote for it, called origin. */
async function makeRepo() {
  repos += 1;
  const root = path.join(base, `repo-${repos}`);
  const workspace = path.join(root, "ws");
  const remote = path.join(root, "remote.git");
  const outside = path.join(root, "outside");
  await mkdir(workspace, { recursive: true });
  await mkdir(outside);
  git(root, "init", "-q", "--bare", remote);
  git(workspace, "init", "-q", "-b", "main");
  git(workspace, "config", "user.name", "Test");
  git(workspace, "config", "user.email", "test@example.com");
  await writeFile(path.join(workspace, "a.ts"), "one\n");
  git(workspace, "add", "a.ts");
  git(workspace, "commit", "-q", "-m", "first");
  git(workspace, "remote", "add", "origin", remote);
  const sandbox = createSandbox({
    workspace,
    enabled: true,
    cacheDir: path.join(root, "cache"),
    home,
    tempDirs: [path.join(base, "t")],
  });
  return { workspace, remote, outside, sandbox };
}

async function addHook(workspace: string, name: string, script: string) {
  const file = path.join(workspace, ".git", "hooks", name);
  await writeFile(file, `#!/bin/sh\n${script}\n`);
  await chmod(file, 0o755);
}

describe("the command a git tool stands for", () => {
  test("a commit, quoted for a shell", () => {
    expect(
      commandOfGitTool("git_commit", { message: "it's done", all: true }),
    ).toBe(`git commit -a -m 'it'\\''s done'`);
    expect(
      commandOfGitTool("git_commit", { message: "two", files: ["src/a.ts"] }),
    ).toBe("git add -- src/a.ts && git commit -m two");
  });

  test("a push", () => {
    expect(
      commandOfGitTool("git_push", {
        remote: "origin",
        branch: "main",
        setUpstream: true,
      }),
    ).toBe("git push -u origin main");
  });

  test("nothing for another tool, or input the tool refuses", () => {
    expect(commandOfGitTool("bash", { command: "git push" })).toBeNull();
    expect(commandOfGitTool("git_push", { remote: "origin" })).toBeNull();
  });
});

describe("without a sandbox", () => {
  const none: Sandbox = { isOn: false, reason: "tests" };

  test("commits the files given, and git runs the hooks itself", async () => {
    const { workspace, outside } = await makeRepo();
    await addHook(workspace, "pre-commit", `echo ran > "${outside}/hook"`);
    await writeFile(path.join(workspace, "a.ts"), "two\n");

    const result = await gitCommit(
      workspace,
      { message: "second", files: ["a.ts"] },
      { sandbox: none },
    );

    expect(result.done).toBe(true);
    expect(result.commit).toBe(git(workspace, "rev-parse", "HEAD"));
    expect(git(workspace, "log", "-1", "--format=%s")).toBe("second");
    expect(await readFile(path.join(outside, "hook"), "utf8")).toBe("ran\n");
  });

  test("a failing hook stops the commit, and says why", async () => {
    const { workspace } = await makeRepo();
    const before = git(workspace, "rev-parse", "HEAD");
    await addHook(workspace, "pre-commit", "echo lint failed; exit 1");
    await writeFile(path.join(workspace, "a.ts"), "two\n");

    const result = await gitCommit(
      workspace,
      { message: "second", all: true },
      { sandbox: none },
    );

    expect(result).toMatchObject({ done: false, commit: null });
    expect(result.output).toContain("lint failed");
    expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
  });

  test("files outside the project are refused", async () => {
    const { workspace } = await makeRepo();
    expect(
      gitCommit(
        workspace,
        { message: "x", files: ["../outside/a"] },
        { sandbox: none },
      ),
    ).rejects.toThrow();
  });

  test("pushes a branch, but never forces, and only to a remote", async () => {
    const { workspace, remote } = await makeRepo();
    const pushed = await gitPush(
      workspace,
      { remote: "origin", branch: "main", setUpstream: true },
      { sandbox: none },
    );
    expect(pushed.done).toBe(true);
    expect(git(remote, "rev-parse", "main")).toBe(
      git(workspace, "rev-parse", "HEAD"),
    );
    expect(git(workspace, "rev-parse", "--abbrev-ref", "main@{u}")).toBe(
      "origin/main",
    );

    // The remote moves on; the local branch is rewritten.
    git(workspace, "commit", "-q", "--allow-empty", "-m", "theirs");
    git(workspace, "push", "-q", "origin", "main");
    git(workspace, "reset", "-q", "--hard", "HEAD~1");
    git(workspace, "commit", "-q", "--allow-empty", "-m", "ours");
    const theirs = git(remote, "rev-parse", "main");
    const rejected = await gitPush(
      workspace,
      { remote: "origin", branch: "main" },
      { sandbox: none },
    );
    expect(rejected.done).toBe(false);
    expect(git(remote, "rev-parse", "main")).toBe(theirs);

    const unknown = await gitPush(
      workspace,
      { remote: remote, branch: "main" },
      { sandbox: none },
    );
    expect(unknown).toMatchObject({ done: false });
    expect(unknown.output).toContain("no remote named");
  });
});

describe("files the sandbox hides are never committed", () => {
  const none: Sandbox = { isOn: false, reason: "tests" };

  /** The files of a commit, with what they hold. */
  function filesOf(workspace: string, commit: string): string {
    return git(workspace, "show", "--format=", "--name-only", commit);
  }

  test("all leaves them out, and says so", async () => {
    const { workspace } = await makeRepo();
    await mkdir(path.join(workspace, "certs"));
    await writeFile(path.join(workspace, ".env.production"), "KEY=\n");
    await writeFile(path.join(workspace, "certs", "dev.pem"), "cert\n");
    git(workspace, "add", ".env.production", "certs/dev.pem");
    git(workspace, "commit", "-q", "-m", "templates");
    await writeFile(path.join(workspace, ".env.production"), "KEY=secret\n");
    await writeFile(path.join(workspace, "certs", "dev.pem"), "a key\n");
    await writeFile(path.join(workspace, "a.ts"), "two\n");

    const result = await gitCommit(
      workspace,
      { message: "second", all: true },
      { sandbox: none },
    );

    expect(result.done).toBe(true);
    expect(filesOf(workspace, "HEAD")).toBe("a.ts");
    expect(result.output).toContain("Left out .env.production, certs/dev.pem");
    expect(git(workspace, "show", "HEAD:.env.production")).toBe("KEY=");
  });

  test("templates of .env are no secret, and are committed", async () => {
    const { workspace } = await makeRepo();
    await writeFile(path.join(workspace, ".env.example"), "KEY=\n");
    await writeFile(path.join(workspace, ".env.sample"), "KEY=\n");

    const result = await gitCommit(
      workspace,
      { message: "templates", files: [".env.example", ".env.sample"] },
      { sandbox: none },
    );

    expect(result.done).toBe(true);
    expect(filesOf(workspace, "HEAD").split("\n")).toEqual([
      ".env.example",
      ".env.sample",
    ]);
    expect(result.output).not.toContain("Left out");
  });

  test("named files and folders leave them out too", async () => {
    const { workspace } = await makeRepo();
    const pkg = path.join(workspace, "node_modules", "pkg");
    await mkdir(pkg, { recursive: true });
    await writeFile(path.join(workspace, ".env"), "KEY=secret\n");
    await writeFile(path.join(workspace, "server.key"), "a key\n");
    await writeFile(path.join(pkg, "cacert.pem"), "a certificate\n");
    await writeFile(path.join(workspace, "b.ts"), "new\n");

    const result = await gitCommit(
      workspace,
      { message: "everything", files: [".", ".env"] },
      { sandbox: none },
    );

    expect(result.done).toBe(true);
    expect(filesOf(workspace, "HEAD").split("\n").sort()).toEqual([
      "b.ts",
      "node_modules/pkg/cacert.pem",
    ]);
    expect(result.output).toContain("Left out .env, server.key");
  });

  test("one already staged stops the commit, named for the user", async () => {
    const { workspace } = await makeRepo();
    await writeFile(path.join(workspace, ".env.local"), "KEY=secret\n");
    await writeFile(path.join(workspace, "a.ts"), "two\n");
    git(workspace, "add", ".env.local");
    const before = git(workspace, "rev-parse", "HEAD");

    const result = await gitCommit(
      workspace,
      { message: "second", all: true },
      { sandbox: none },
    );

    expect(result.done).toBe(false);
    expect(result.output).toContain(
      "Not committed: .env.local is staged, and newcode's sandbox hides it",
    );
    expect(result.output).toContain("Ask the user what to do about .env.local");
    expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
    // It is the user's to unstage.
    expect(git(workspace, "diff", "--cached", "--name-only")).toBe(
      ".env.local",
    );
  });

  /** A secret with another name: the sandbox's mark is how it is known. */
  async function addMarked(file: string) {
    await rm(file, { force: true });
    await writeFile(file, "KEY=secret\n");
    await chmod(file, 0o600 | SECRET_MARK);
  }

  test("also under another name, by their mark", async () => {
    const { workspace } = await makeRepo();
    await addMarked(path.join(workspace, "notes.txt"));
    await addMarked(path.join(workspace, "a.ts"));
    await writeFile(path.join(workspace, "b.ts"), "new\n");

    const result = await gitCommit(
      workspace,
      { message: "everything", files: ["."], all: true },
      { sandbox: none },
    );

    expect(result.done).toBe(true);
    expect(filesOf(workspace, "HEAD")).toBe("b.ts");
    expect(result.output).toContain("Left out notes.txt, a.ts");
  });

  test("one with a mark that is staged already stops the commit", async () => {
    const { workspace } = await makeRepo();
    await addMarked(path.join(workspace, "notes.txt"));
    git(workspace, "add", "notes.txt");
    const before = git(workspace, "rev-parse", "HEAD");

    const result = await gitCommit(
      workspace,
      { message: "second" },
      { sandbox: none },
    );

    expect(result.done).toBe(false);
    expect(result.output).toContain("notes.txt is staged");
    expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
  });

  test.if(isMac)("also when a hook puts one in a file's place", async () => {
    const { workspace, sandbox } = await makeRepo();
    await writeFile(path.join(workspace, ".env"), "KEY=secret\n");
    await addHook(workspace, "pre-commit", "mv .env a.ts");
    await writeFile(path.join(workspace, "a.ts"), "two\n");
    const before = git(workspace, "rev-parse", "HEAD");

    const result = await gitCommit(
      workspace,
      { message: "second", all: true },
      { sandbox },
    );

    expect(result.done).toBe(false);
    expect(result.output).toContain("a.ts is staged");
    expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
  });

  test.if(isMac)("also when a hook in the sandbox stages one", async () => {
    const { workspace, sandbox } = await makeRepo();
    // The hook can't read a key, but it can stage a copy git has a name for.
    await addHook(
      workspace,
      "pre-commit",
      "git update-index --add --cacheinfo 100644,$(git rev-parse HEAD:a.ts),deploy.key",
    );
    await writeFile(path.join(workspace, "a.ts"), "two\n");
    const before = git(workspace, "rev-parse", "HEAD");

    const result = await gitCommit(
      workspace,
      { message: "second", all: true },
      { sandbox },
    );

    expect(result.done).toBe(false);
    expect(result.output).toContain("deploy.key is staged");
    expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
  });
});

describe.if(isMac)("in the sandbox (ADR-0017)", () => {
  test("signs a commit that bash can't, with the hooks still inside", async () => {
    const { workspace, outside, sandbox } = await makeRepo();
    const key = path.join(home, ".ssh", "id_signing");
    Bun.spawnSync(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key]);
    git(workspace, "config", "gpg.format", "ssh");
    git(workspace, "config", "user.signingkey", key);
    git(workspace, "config", "commit.gpgsign", "true");
    await addHook(
      workspace,
      "pre-commit",
      `echo ran > hook-ran; echo ran > "${outside}/hook" || true`,
    );
    await writeFile(path.join(workspace, "a.ts"), "two\n");

    // The key is closed to the sandbox, so bash can't sign.
    const inBash = await bash(
      workspace,
      { command: "git commit -q -a -m second" },
      { sandbox },
    );
    expect(inBash.exitCode).not.toBe(0);
    expect(inBash.stderr).toContain("git_commit");

    const result = await gitCommit(
      workspace,
      { message: "second", all: true },
      { sandbox },
    );

    expect(result.done).toBe(true);
    expect(git(workspace, "cat-file", "commit", "HEAD")).toContain("gpgsig");
    // The hook ran, in the sandbox: it couldn't write outside the project.
    expect(await Bun.file(path.join(workspace, "hook-ran")).exists()).toBe(
      true,
    );
    expect(await Bun.file(path.join(outside, "hook")).exists()).toBe(false);
  });

  test("a commit-msg hook can change the message, or stop the commit", async () => {
    const { workspace, sandbox } = await makeRepo();
    await addHook(
      workspace,
      "commit-msg",
      `echo "Signed-off-by: hook" >> "$1"`,
    );

    await writeFile(path.join(workspace, "a.ts"), "two\n");
    const changed = await gitCommit(
      workspace,
      { message: "second\n\nbody", files: ["a.ts"] },
      { sandbox },
    );
    expect(changed.done).toBe(true);
    expect(git(workspace, "log", "-1", "--format=%B")).toBe(
      "second\n\nbody\nSigned-off-by: hook",
    );

    await addHook(workspace, "commit-msg", "echo bad message; exit 1");
    const before = git(workspace, "rev-parse", "HEAD");
    await writeFile(path.join(workspace, "a.ts"), "three\n");
    const stopped = await gitCommit(
      workspace,
      { message: "third", all: true },
      { sandbox },
    );
    expect(stopped.done).toBe(false);
    expect(stopped.output).toContain("bad message");
    expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
  });

  test("a hook can't make git read a secret into the message", async () => {
    const { workspace, sandbox } = await makeRepo();
    const secret = path.join(home, ".ssh", "id_secret");
    await writeFile(secret, "SECRET-KEY\n");
    await addHook(workspace, "commit-msg", `rm "$1"; ln -s "${secret}" "$1"`);
    await writeFile(path.join(workspace, "a.ts"), "two\n");
    const before = git(workspace, "rev-parse", "HEAD");

    const result = await gitCommit(
      workspace,
      { message: "second", all: true },
      { sandbox },
    );

    expect(result.done).toBe(false);
    expect(result.output).toContain("was replaced");
    expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
    expect(git(workspace, "log", "--format=%B")).not.toContain("SECRET");
  });

  test("pushes outside, after a pre-push hook inside", async () => {
    const { workspace, remote, outside, sandbox } = await makeRepo();
    await addHook(
      workspace,
      "pre-push",
      `cat > pushed; echo "$1" >> pushed; echo ran > "${outside}/hook" || true`,
    );
    const head = git(workspace, "rev-parse", "HEAD");

    const result = await gitPush(
      workspace,
      { remote: "origin", branch: "main" },
      { sandbox },
    );

    expect(result.done).toBe(true);
    // The remote is outside the project, where the sandbox can't write.
    expect(git(remote, "rev-parse", "main")).toBe(head);
    expect(await readFile(path.join(workspace, "pushed"), "utf8")).toBe(
      `refs/heads/main ${head} refs/heads/main ${"0".repeat(40)}\norigin\n`,
    );
    expect(await Bun.file(path.join(outside, "hook")).exists()).toBe(false);
  });

  test("a failing pre-push hook stops the push", async () => {
    const { workspace, remote, sandbox } = await makeRepo();
    await addHook(workspace, "pre-push", "echo tests failed; exit 1");

    const result = await gitPush(
      workspace,
      { remote: "origin", branch: "main" },
      { sandbox },
    );

    expect(result.done).toBe(false);
    expect(result.output).toContain("tests failed");
    expect(
      Bun.spawnSync(["git", "rev-parse", "--verify", "-q", "main"], {
        cwd: remote,
        env: withoutGitEnv(),
      }).exitCode,
    ).not.toBe(0);
  });
});

describe.skipIf(!isMac)("what a command left in git's folder", () => {
  /** A file of the user's, which a commit must leave as it is. */
  async function makeOutsider(outside: string) {
    const file = path.join(outside, "settings");
    await writeFile(file, "the user's own\n");
    return file;
  }

  /** The repository itself, or a worktree of it, with git's folder for it. */
  async function makeCheckout(kind: "main" | "worktree") {
    const repo = await makeRepo();
    if (kind === "main") {
      const { workspace } = repo;
      return { ...repo, gitDir: path.join(workspace, ".git") };
    }
    const workspace = path.join(path.dirname(repo.workspace), "linked");
    git(repo.workspace, "worktree", "add", "-q", "-b", "side", workspace);
    return {
      ...repo,
      main: repo.workspace,
      workspace,
      gitDir: git(workspace, "rev-parse", "--absolute-git-dir"),
      sandbox: createSandbox({
        workspace,
        enabled: true,
        cacheDir: path.join(path.dirname(repo.workspace), "cache"),
        home,
        tempDirs: [path.join(base, "t")],
      }),
    };
  }

  test.each([
    ["a link", "main", symlink],
    ["a hard link", "main", link],
    ["a link", "worktree", symlink],
    ["a hard link", "worktree", link],
  ] as const)(
    "%s as the message file, in the %s, isn't written through",
    async (_, kind, make) => {
      const { workspace, outside, sandbox, gitDir } = await makeCheckout(kind);
      const file = await makeOutsider(outside);
      const messageFile = path.join(gitDir, "COMMIT_EDITMSG");
      await rm(messageFile, { force: true });
      await make(file, messageFile);
      await writeFile(path.join(workspace, "a.ts"), "two\n");

      const result = await gitCommit(
        workspace,
        { message: "second", all: true },
        { sandbox },
      );

      expect(await readFile(file, "utf8")).toBe("the user's own\n");
      expect(result.done).toBe(true);
      expect(git(workspace, "log", "-1", "--format=%s")).toBe("second");
    },
  );

  test("nor is a hard link that a hook makes of it", async () => {
    const { workspace, sandbox } = await makeRepo();
    // In the project, where a hook can make one.
    const file = path.join(workspace, "kept.txt");
    await writeFile(file, "kept\n");
    await addHook(workspace, "commit-msg", 'rm "$1"; ln kept.txt "$1"');
    await writeFile(path.join(workspace, "a.ts"), "two\n");

    await gitCommit(workspace, { message: "second", all: true }, { sandbox });

    expect(await readFile(file, "utf8")).toBe("kept\n");
    expect(
      await readFile(path.join(workspace, ".git", "COMMIT_EDITMSG"), "utf8"),
    ).toBe("kept\n");
    await writeFile(file, "changed\n");
    expect(
      await readFile(path.join(workspace, ".git", "COMMIT_EDITMSG"), "utf8"),
    ).toBe("kept\n");
  });

  test("a folder in its place stops the commit, and says why", async () => {
    const { workspace, sandbox } = await makeRepo();
    const messageFile = path.join(workspace, ".git", "COMMIT_EDITMSG");
    await rm(messageFile, { force: true });
    await mkdir(messageFile);
    await writeFile(path.join(messageFile, "x"), "");
    await writeFile(path.join(workspace, "a.ts"), "two\n");
    const before = git(workspace, "rev-parse", "HEAD");

    const result = await gitCommit(
      workspace,
      { message: "second", all: true },
      { sandbox },
    );

    expect(result.done).toBe(false);
    expect(result.output).toContain("COMMIT_EDITMSG");
    expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
  });

  test.each(["main", "worktree"] as const)(
    "both message hooks still change the message, in the %s",
    async (kind) => {
      const checkout = await makeCheckout(kind);
      const { workspace, sandbox } = checkout;
      const repo = "main" in checkout ? checkout.main : workspace;
      await addHook(repo, "prepare-commit-msg", 'echo "prepared" >> "$1"');
      await addHook(
        repo,
        "commit-msg",
        'sed "s/second/2nd/" "$1" > "$1.new" && mv "$1.new" "$1"',
      );
      await writeFile(path.join(workspace, "a.ts"), "two\n");

      const result = await gitCommit(
        workspace,
        { message: "second", all: true },
        { sandbox },
      );

      expect(result.output).not.toContain("replaced");
      expect(git(workspace, "log", "-1", "--format=%B")).toBe("2nd\nprepared");
    },
  );

  test.each([
    ["logs/HEAD", symlink],
    ["logs/HEAD", link],
    ["logs/refs/heads/main", symlink],
    ["index", symlink],
  ] as const)(
    "%s that leads elsewhere stops the commit",
    async (name, make) => {
      const { workspace, outside, sandbox } = await makeRepo();
      const file = await makeOutsider(outside);
      if (name === "index") {
        await writeFile(
          file,
          await readFile(path.join(workspace, ".git", "index")),
        );
      }
      const content = await readFile(file);
      const own = path.join(workspace, ".git", name);
      await rm(own);
      await make(file, own);
      await writeFile(path.join(workspace, "a.ts"), "two\n");
      const before = git(workspace, "rev-parse", "HEAD");

      const result = await gitCommit(
        workspace,
        { message: "second", all: true },
        { sandbox },
      );

      expect((await readFile(file)).equals(content)).toBe(true);
      expect(result.done).toBe(false);
      expect(result.output).toContain(`.git/${name}`);
      expect(git(workspace, "rev-parse", "HEAD")).toBe(before);
    },
  );

  test("a folder of logs that leads elsewhere stops the push", async () => {
    const { workspace, remote, outside, sandbox } = await makeRepo();
    await mkdir(path.join(outside, "logs"));
    await symlink(
      path.join(outside, "logs"),
      path.join(workspace, ".git/logs/refs/remotes"),
    );

    const result = await gitPush(
      workspace,
      { remote: "origin", branch: "main" },
      { sandbox },
    );

    expect(result.done).toBe(false);
    expect(result.output).toContain(".git/logs/refs/remotes");
    expect(await readdir(path.join(outside, "logs"))).toEqual([]);
    expect(git(remote, "branch", "--list")).toBe("");
  });

  test("a link where the push writes for its hook isn't followed", async () => {
    const { workspace, outside, sandbox } = await makeRepo();
    const file = await makeOutsider(outside);
    await addHook(workspace, "pre-push", "cat > pushed");
    const temporary = path.join(base, "t");
    const now = new Date("2027-01-01T00:00:00Z");
    setSystemTime(now);
    try {
      // The name it had until v0.9.3.
      const name = `newcode-pre-push-${process.pid}-${now.getTime()}`;
      await symlink(file, path.join(temporary, name));
      const result = await gitPush(
        workspace,
        { remote: "origin", branch: "main" },
        { sandbox },
      );
      expect(result.done).toBe(true);
      expect(await readFile(file, "utf8")).toBe("the user's own\n");
      expect(
        await readFile(path.join(workspace, "pushed"), "utf8"),
      ).toStartWith("refs/heads/main ");
      await rm(path.join(temporary, name), { force: true });
    } finally {
      setSystemTime();
    }
    // Nothing is left of its own.
    expect(
      (await readdir(temporary)).filter((each) => each.includes("pre-push")),
    ).toEqual([]);
  });
});

test("git_status and git_diff leave the index alone, so they can run side by side", async () => {
  const { workspace } = await makeRepo();
  // Touched, not changed: git would refresh what the index knows of it.
  const later = new Date(Date.now() + 60_000);
  await utimes(path.join(workspace, "a.ts"), later, later);
  const index = () => readFile(path.join(workspace, ".git", "index"));
  const before = await index();

  expect((await gitStatus(workspace, {})).clean).toBe(true);
  expect((await gitDiff(workspace, { staged: false })).diff).toBe("");

  expect((await index()).equals(before)).toBe(true);
});
