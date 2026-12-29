import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { CHECKPOINT_LIMITS, openCheckpoints } from "../checkpoints/checkpoints";
import { discoverProjectContext } from "../project-context/discover";
import { createSandbox, type Sandbox } from "../sandbox/sandbox";
import { gitCommit } from "../tools/git-tools";
import { gitDiff, gitStatus } from "../tools/runners";

const isMac = process.platform === "darwin";

let base: string;
let home: string;
let root: string;
let marks: string;
const saved = {
  HOME: process.env.HOME,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
};

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-own-git-")));
  home = path.join(base, "home");
  root = path.join(base, "repo");
  marks = path.join(base, "marks");
  await Promise.all([home, root, marks].map((dir) => mkdir(dir)));
  // Git reads the user's own settings from here.
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  await makeRepo(root);
});
afterEach(async () => {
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

/** One commit, with a changed file and a new one on top. */
async function makeRepo(dir: string) {
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  await writeFile(path.join(dir, ".gitattributes"), "*.txt diff=x filter=x\n");
  await writeFile(path.join(dir, "a.txt"), "one\n");
  await writeFile(path.join(dir, "b.ts"), "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
  // As long as before, so that git has to read it.
  await writeFile(path.join(dir, "a.txt"), "two\n");
  await writeFile(path.join(dir, "new.txt"), "new\n");
}

/** A program that leaves a mark when it is started. */
async function program(name: string, script = "cat"): Promise<string> {
  const file = path.join(base, `program-${name}`);
  await writeFile(file, `#!/bin/sh\n: > "${marks}/${name}"\n${script}\n`);
  await chmod(file, 0o755);
  return file;
}

const started = async () => (await readdir(marks)).sort();

const [, major = "0", minor = "0"] =
  /(\d+)\.(\d+)/.exec(git(tmpdir(), "--version")) ?? [];
const hasHooksInSettings = Number(major) * 1000 + Number(minor) >= 2054;

/** Each names a program in the repository's own settings. */
const SETTINGS = {
  "core.fsmonitor": async () => {
    git(root, "config", "core.fsmonitor", await program("x", "printf '/\\0'"));
  },
  "diff.external": async () => {
    git(root, "config", "diff.external", await program("x", "exit 0"));
  },
  "diff.x.command": async () => {
    git(root, "config", "diff.x.command", await program("x", "exit 0"));
  },
  "diff.x.textconv": async () => {
    git(root, "config", "diff.x.textconv", await program("x", 'cat "$1"'));
  },
  "filter.x.clean": async () => {
    git(root, "config", "filter.x.clean", await program("x"));
    git(root, "config", "filter.x.required", "true");
  },
  "filter.x.process": async () => {
    git(root, "config", "filter.x.process", await program("x", "exit 1"));
    git(root, "config", "filter.x.required", "true");
  },
  "a filter in an included file": async () => {
    const included = path.join(root, ".git", "more");
    git(root, "config", "-f", included, "filter.x.clean", await program("x"));
    git(root, "config", "include.path", included);
  },
  "a filter of a submodule": async () => {
    const inner = path.join(root, "inner");
    await mkdir(inner);
    await makeRepo(inner);
    git(root, "add", "inner");
    git(inner, "config", "filter.x.clean", await program("x"));
  },
  "a hook": async () => {
    const hooks = path.join(base, "hooks");
    await mkdir(hooks);
    await Bun.write(
      path.join(hooks, "post-index-change"),
      Bun.file(await program("x")),
    );
    await chmod(path.join(hooks, "post-index-change"), 0o755);
    git(root, "config", "core.hooksPath", hooks);
  },
  // Since git 2.54; not turned off with those in a folder.
  "hooks in the settings": async () => {
    const file = await program("x", "exit 0");
    for (const event of ["post-index-change", "reference-transaction"]) {
      git(root, "config", "--add", "hook.a b.event", event);
    }
    git(root, "config", "hook.a b.command", file);
  },
  "a remote that has the missing files": async () => {
    const blob = git(root, "rev-parse", "HEAD:a.txt");
    const uploadPack = await program("x", "exit 1");
    git(root, "config", "remote.o.url", base);
    git(root, "config", "remote.o.uploadpack", uploadPack);
    git(root, "config", "remote.o.promisor", "true");
    git(root, "config", "extensions.partialClone", "o");
    git(root, "config", "core.repositoryformatversion", "1");
    await rm(path.join(root, ".git/objects", blob.slice(0, 2), blob.slice(2)));
  },
};

const settings = Object.entries(SETTINGS);

describe("newcode's own git calls start no program that a repository names", () => {
  test.each(settings)("git_status: %s", async (_name, set) => {
    await set();
    const { unstaged, untracked } = await gitStatus(root, {});

    expect(await started()).toEqual([]);
    expect(unstaged).toContain("a.txt");
    expect(untracked).toContain("new.txt");
  });

  test.each(settings)("git_diff: %s", async (name, set) => {
    await set();
    const diffs = [];
    for (const staged of [false, true]) {
      try {
        diffs.push((await gitDiff(root, { staged })).diff);
      } catch {
        // Without the file there is nothing to show.
        expect(name).toContain("missing files");
      }
    }

    expect(await started()).toEqual([]);
    if (!name.includes("missing files")) {
      expect(diffs[0]).toContain("-one\n+two\n");
    }
  });

  test.each(settings)("starting in a project: %s", async (_name, set) => {
    await set();
    const { environment } = await discoverProjectContext({
      workspaceRoot: root,
      homeDir: home,
    });

    expect(await started()).toEqual([]);
    expect(environment.git?.branch).toBe("main");
    expect(environment.tree).toContain("new.txt");
  });

  test.each([
    ...settings,
    [
      "log.showSignature",
      async () => {
        git(root, "config", "log.showSignature", "true");
        git(root, "config", "gpg.program", await program("x", "exit 1"));
      },
    ] as const,
  ])("/undo: %s", async (_name, set) => {
    await set();
    const checkpoints = openCheckpoints({
      workspaceRoot: root,
      sessionId: "session",
      dir: path.join(base, "checkpoints"),
      limits: CHECKPOINT_LIMITS,
    });
    try {
      checkpoints.beginTurn("Change b");
      await checkpoints.record("bash", { command: "true" }, async () => {
        await writeFile(path.join(root, "b.ts"), "two\n");
        commitSigned("Signed");
      });
      await checkpoints.diff();
      await checkpoints.undo();
    } finally {
      checkpoints.close();
    }

    expect(await started()).toEqual([]);
    expect(await Bun.file(path.join(root, "b.ts")).text()).toBe("one\n");
  });
});

/** A commit with a signature that isn't one, made without signing it. */
function commitSigned(message: string) {
  const made = Bun.spawnSync(
    ["git", "hash-object", "-t", "commit", "-w", "--stdin"],
    {
      cwd: root,
      env: { ...withoutGitEnv(), HOME: home },
      stdin: Buffer.from(
        [
          `tree ${git(root, "rev-parse", "HEAD^{tree}")}`,
          `parent ${git(root, "rev-parse", "HEAD")}`,
          "author Test <test@example.com> 1 +0000",
          "committer Test <test@example.com> 1 +0000",
          "gpgsig -----BEGIN PGP SIGNATURE-----",
          " ",
          " x",
          " -----END PGP SIGNATURE-----",
          "",
          `${message}\n`,
        ].join("\n"),
      ),
    },
  );
  // Not by the hook of a test: this git isn't newcode's.
  git(
    root,
    "-c",
    "hook.a b.enabled=false",
    "update-ref",
    "refs/heads/main",
    made.stdout.toString().trim(),
  );
}

describe("the user's own settings still count", () => {
  /** Turns `two` into `one`, so that the changed file is as it was. */
  const tidy = "sed s/two/one/";

  test("a filter of theirs says what has changed", async () => {
    git(root, "config", "--global", "filter.x.clean", tidy);

    expect((await gitStatus(root, {})).unstaged).toEqual([]);
    expect((await gitDiff(root, { staged: false })).diff).toBe("");
  });

  test("also when the repository has another by that name", async () => {
    git(root, "config", "--global", "filter.x.clean", tidy);
    git(root, "config", "filter.x.clean", await program("x"));

    expect((await gitStatus(root, {})).unstaged).toEqual([]);
    expect(await started()).toEqual([]);

    // Git prefers this kind, so with it off there is no filter at all.
    git(root, "config", "--global", "filter.x.required", "true");
    git(root, "config", "filter.x.process", await program("y", "exit 1"));
    expect((await gitStatus(root, {})).unstaged).toEqual(["a.txt"]);
    expect(await started()).toEqual([]);
  });

  test("also with a name or a folder that isn't in English", async () => {
    const folder = path.join(base, "Für mich");
    await mkdir(folder);
    const script = path.join(folder, "tidy");
    await writeFile(script, `#!/bin/sh\n${tidy}\n`);
    await chmod(script, 0o755);
    git(root, "config", "--global", "filter.x.clean", `'${script}'`);
    git(root, "config", "filter.x.clean", await program("x"));
    git(root, "config", "user.name", "Jürgen");

    expect((await gitStatus(root, {})).unstaged).toEqual([]);
    expect(await started()).toEqual([]);
  });

  test.each([
    ["lfs.extension.y.clean", "program"],
    ["lfs.EXTENSION.y.clean", "program"],
    // Git LFS reads the settings line by line.
    ["foo.bar", "x\nlfs.extension.y.clean=program"],
  ])(
    "Git LFS is off where the repository gives it a program: %s",
    async (name, value) => {
      await writeFile(path.join(root, ".gitattributes"), "*.txt filter=lfs\n");
      git(root, "config", "--global", "filter.lfs.clean", await program("lfs"));
      git(root, "config", name, value);

      await gitStatus(root, {});
      expect(await started()).toEqual([]);
    },
  );
});

describe("a filter whose name can't be turned off stops the call", () => {
  test.each([
    ["with a =", Buffer.from("x=y")],
    ["that isn't text", Buffer.from([0xff])],
  ])("%s", async (_name, filter) => {
    await Bun.write(
      path.join(root, ".gitattributes"),
      Buffer.concat([Buffer.from("*.txt filter="), filter, Buffer.from("\n")]),
    );
    const config = path.join(root, ".git", "config");
    await Bun.write(
      config,
      Buffer.concat([
        Buffer.from(await Bun.file(config).arrayBuffer()),
        Buffer.from('[filter "'),
        filter,
        Buffer.from(`"]\n  clean = ${await program("x")}\n`),
      ]),
    );

    await expect(gitStatus(root, {})).rejects.toThrow("filter");
    await expect(gitDiff(root, { staged: false })).rejects.toThrow("filter");
    const { environment } = await discoverProjectContext({
      workspaceRoot: root,
      homeDir: home,
    });
    expect(environment.git).toBeNull();
    expect(await started()).toEqual([]);
  });
});

test("a submodule that moved to another commit is still a change", async () => {
  const inner = path.join(root, "inner");
  await mkdir(inner);
  await makeRepo(inner);
  git(root, "add", "inner");
  git(root, "commit", "-q", "-m", "inner");
  git(inner, "commit", "-q", "-a", "-m", "second");

  expect((await gitStatus(root, {})).unstaged).toContain("inner");
});

const sandboxOf = (workspace: string) =>
  createSandbox({
    workspace,
    enabled: true,
    cacheDir: path.join(base, "cache"),
    home,
    tempDirs: [],
  });

describe("git_commit", () => {
  const none: Sandbox = { isOn: false, reason: "tests" };

  test("doesn't ask the repository's program what has changed", async () => {
    await SETTINGS["core.fsmonitor"]();

    const result = await gitCommit(
      root,
      { message: "second", all: true },
      { sandbox: none },
    );

    expect(result.done).toBe(true);
    expect(await started()).toEqual([]);
  });

  test.if(isMac)("starts nothing of a submodule's", async () => {
    await SETTINGS["a filter of a submodule"]();
    git(
      path.join(root, "inner"),
      "config",
      "core.fsmonitor",
      await program("monitor", "printf '/\\0'"),
    );

    const result = await gitCommit(
      root,
      { message: "second", all: true, files: ["a.txt", "inner"] },
      { sandbox: sandboxOf(root) },
    );

    expect(result.done).toBe(true);
    expect(await started()).toEqual([]);
  });

  test.if(isMac)(
    "with nothing staged, says so and starts nothing",
    async () => {
      await SETTINGS["a filter of a submodule"]();
      git(root, "commit", "-q", "-m", "inner");

      const result = await gitCommit(
        root,
        { message: "second" },
        { sandbox: sandboxOf(root) },
      );

      expect(result.done).toBe(false);
      expect(result.output).toContain("Nothing is staged");
      expect(await started()).toEqual([]);
    },
  );

  test.if(isMac)("takes no tag for a merge", async () => {
    await SETTINGS["a filter of a submodule"]();
    git(root, "commit", "-q", "-m", "inner");
    git(root, "tag", "MERGE_HEAD");

    const result = await gitCommit(
      root,
      { message: "second" },
      { sandbox: sandboxOf(root) },
    );

    expect(result.output).toContain("Nothing is staged");
    expect(await started()).toEqual([]);
  });

  test.if(isMac)("ends a merge that changes nothing", async () => {
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "second");
    git(root, "checkout", "-q", "-b", "side", "HEAD~1");
    git(root, "commit", "-q", "--allow-empty", "-m", "side");
    git(root, "checkout", "-q", "main");
    git(root, "merge", "-q", "--no-commit", "--no-ff", "-s", "ours", "side");

    const result = await gitCommit(
      root,
      { message: "merged" },
      { sandbox: sandboxOf(root) },
    );

    expect(result.done).toBe(true);
    expect(git(root, "log", "-1", "--format=%s")).toBe("merged");
  });

  test.if(isMac)("runs hooks in the settings only in the sandbox", async () => {
    // In the sandbox it can't leave the mark outside the project.
    const file = path.join(base, "hook");
    await writeFile(
      file,
      `#!/bin/sh\ntouch "${marks}/x"\ntouch hook-ran\nexit 0\n`,
    );
    await chmod(file, 0o755);
    for (const event of ["pre-commit", "post-commit", "post-index-change"]) {
      git(root, "config", "--add", "hook.mine.event", event);
    }
    git(root, "config", "hook.mine.command", file);

    const result = await gitCommit(
      root,
      { message: "second", all: true },
      { sandbox: sandboxOf(root) },
    );

    expect(result.done).toBe(true);
    expect(await started()).toEqual([]);
    expect(await Bun.file(path.join(root, "hook-ran")).exists()).toBe(
      hasHooksInSettings,
    );
  });

  test.if(isMac)("runs no hook outside the sandbox", async () => {
    const hooks = path.join(root, ".hooks");
    await mkdir(hooks);
    git(root, "config", "core.hooksPath", ".hooks");
    for (const name of ["post-index-change", "reference-transaction"]) {
      const hook = path.join(hooks, name);
      await Bun.write(hook, Bun.file(await program(name)));
      await chmod(hook, 0o755);
    }
    const result = await gitCommit(
      root,
      { message: "second", files: ["a.txt"] },
      { sandbox: sandboxOf(root) },
    );

    expect(result.done).toBe(true);
    expect(await started()).toEqual([]);
  });
});
