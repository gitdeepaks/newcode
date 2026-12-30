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
import {
  createFileReads,
  createGuardedRunTool,
  type ProgramSetting,
} from "../client";
import {
  createPermissions,
  type PermissionAnswer,
  type PermissionRequest,
} from "../permissions/permissions";
import type { PermissionRule } from "../permissions/rule";
import { createSandbox, type Sandbox } from "../sandbox/sandbox";

const isMac = process.platform === "darwin";
const NO_SANDBOX: Sandbox = { isOn: false, reason: "tests" };

let base: string;
let home: string;
let root: string;
let marks: string;
const saved = {
  HOME: process.env.HOME,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
};

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-prog-")));
  home = path.join(base, "home");
  root = path.join(base, "repo");
  marks = path.join(base, "marks");
  await Promise.all([home, root, marks].map((dir) => mkdir(dir)));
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

/** One commit, and a changed file. */
async function makeRepo(dir: string) {
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "test@example.com");
  await writeFile(path.join(dir, ".gitattributes"), "*.txt diff=x filter=x\n");
  await writeFile(path.join(dir, "a.txt"), "one\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
  await writeFile(path.join(dir, "a.txt"), "two\n");
}

/** A program that leaves a mark when it is started. */
async function program(name: string, script = "cat"): Promise<string> {
  const file = path.join(base, `program-${name}`);
  await writeFile(file, `#!/bin/sh\n: > "${marks}/${name}"\n${script}\n`);
  await chmod(file, 0o755);
  return file;
}

const started = async () => (await readdir(marks)).sort();

const realSandbox = () =>
  createSandbox({
    workspace: root,
    enabled: true,
    cacheDir: path.join(base, "cache"),
    home,
    tempDirs: [],
  });

/** An agent in the project, whose user always answers the same. */
function setUp(
  answer: PermissionAnswer,
  {
    sandbox = NO_SANDBOX,
    workspace = root,
    neverAsks = false,
    rules = [],
    trusted = [],
  }: {
    sandbox?: Sandbox;
    workspace?: string;
    neverAsks?: boolean;
    rules?: PermissionRule[];
    trusted?: ProgramSetting[];
  } = {},
) {
  const asked: PermissionRequest[] = [];
  const scopes: string[] = [];
  const permissions = createPermissions({
    workspaceRoot: workspace,
    rules: () => rules,
    ask: async (request) => {
      asked.push(request);
      return answer;
    },
    remember: (_scope, added) => rules.push(...added),
    trustedPrograms: () => trusted,
    trustPrograms: (scope, programs) => {
      scopes.push(scope);
      trusted.push(...programs);
    },
    neverAsks,
    sandboxed: sandbox.isOn,
  });
  const run = createGuardedRunTool({
    workspaceRoot: workspace,
    mode: "build",
    sandbox,
    reads: createFileReads(),
    repeatedCalls: null,
    permissions,
    checkpoints: { record: (_tool, _input, runTool) => runTool() },
  });
  return {
    asked,
    scopes,
    trusted,
    rules,
    bash: (command: string) => run("bash", { command }),
    commit: (message: string) => run("git_commit", { message, all: true }),
  };
}

const NO: PermissionAnswer = { allow: "no", feedback: null };

describe("git commands that read, without a sandbox", () => {
  const CASES: [string, string, () => Promise<string>][] = [
    [
      "core.fsmonitor",
      "git status",
      () => program("core.fsmonitor", "printf '/\\0'"),
    ],
    ["filter.x.clean", "git status", () => program("filter.x.clean")],
    ["filter.x.process", "git diff", () => program("filter.x.process", "exit")],
    ["diff.external", "git diff", () => program("diff.external")],
    ["diff.x.command", "git diff", () => program("diff.x.command")],
    ["diff.x.textconv", "git log -p", () => program("diff.x.textconv")],
    ["gpg.program", "git log --show-signature", () => program("gpg.program")],
    [
      "core.alternateRefsCommand",
      "git log --alternate-refs",
      () => program("core.alternateRefsCommand"),
    ],
    ["merge.x.driver", "git show --remerge-diff", () => program("driver")],
  ];

  test.each(CASES)(
    "%s: asked, with the program, and not run after a no",
    async (name, command, make) => {
      const file = await make();
      git(root, "config", name, file);
      const { asked, bash } = setUp(NO);

      await expect(bash(command)).rejects.toThrow("The user said no");

      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({ tool: "bash", subject: command });
      expect(asked[0]?.questions).toHaveLength(1);
      expect(asked[0]?.questions[0]?.text).toBe(file);
      expect(asked[0]?.questions[0]?.reason.toLowerCase()).toContain(
        name.toLowerCase(),
      );
      expect(await started()).toEqual([]);
    },
  );

  test("a yes for the project is kept for exactly these settings", async () => {
    git(root, "config", "filter.x.clean", await program("one"));
    const { asked, scopes, rules, bash } = setUp({ allow: "project" });

    await bash("git status");
    await bash("git diff");
    expect(asked).toHaveLength(1);
    expect(scopes).toEqual(["project"]);
    expect(rules).toEqual([]);
    expect(await started()).toEqual(["one"]);

    // Another program, then one more, then the first again.
    git(root, "config", "filter.x.clean", await program("two"));
    await bash("git status");
    expect(asked).toHaveLength(2);
    git(root, "config", "diff.external", await program("three"));
    await bash("git status");
    expect(asked).toHaveLength(3);
    expect(asked[2]?.questions.map(({ text }) => text)).toEqual([
      path.join(base, "program-three"),
    ]);
    git(root, "config", "filter.x.clean", path.join(base, "program-one"));
    await bash("git status");
    expect(asked).toHaveLength(3);
  });

  test("a yes for once isn't kept", async () => {
    git(root, "config", "filter.x.clean", await program("one"));
    const { asked, bash } = setUp({ allow: "once" });

    await bash("git status");
    await bash("git status");
    expect(asked).toHaveLength(2);
  });

  test("what the user allowed before doesn't cover a program", async () => {
    git(root, "config", "filter.x.clean", await program("one"));
    const { asked, bash } = setUp(NO, {
      rules: [{ effect: "allow", tool: "bash", match: "git status" }],
    });

    await expect(bash("git status")).rejects.toThrow("The user said no");
    expect(asked).toHaveLength(1);
  });

  test("but a rule that allows every command does", async () => {
    git(root, "config", "filter.x.clean", await program("one"));
    const { asked, bash } = setUp(NO, {
      rules: [{ effect: "allow", tool: "bash", match: "*" }],
    });

    await bash("git status");
    expect(asked).toEqual([]);
  });

  test("a setting in an included file counts, and so does its change", async () => {
    git(root, "config", "include.path", "../project-config");
    const write = async (name: string) =>
      writeFile(
        path.join(root, "project-config"),
        `[filter "x"]\n  clean = ${await program(name)}\n`,
      );
    await write("one");
    const { asked, bash } = setUp({ allow: "project" });

    await bash("git status");
    await write("two");
    await bash("git status");
    expect(asked).toHaveLength(2);
  });

  test("a submodule's settings count, and name its folder", async () => {
    const inner = path.join(root, "libs", "inner");
    await mkdir(inner, { recursive: true });
    await makeRepo(inner);
    git(root, "add", "libs/inner");
    git(inner, "config", "filter.x.clean", await program("inner"));
    const { asked, bash } = setUp(NO);

    await expect(bash("git status")).rejects.toThrow("The user said no");
    expect(asked[0]?.questions[0]?.reason).toContain("libs/inner");
    expect(await started()).toEqual([]);
  });

  test("a hook that reading starts counts, with its content", async () => {
    const hook = path.join(root, ".git", "hooks", "post-index-change");
    await mkdir(path.dirname(hook), { recursive: true });
    await Bun.write(hook, Bun.file(await program("hook")));
    await chmod(hook, 0o755);
    const { asked, bash } = setUp({ allow: "project" });

    await bash("git status");
    await bash("git status");
    expect(asked).toHaveLength(1);
    expect(asked[0]?.questions[0]?.text).toContain("post-index-change");

    await writeFile(hook, "#!/bin/sh\n: again\n");
    await bash("git status");
    expect(asked).toHaveLength(2);
  });

  test("a hook of the project's counts, though the user names its folder", async () => {
    const hook = path.join(root, ".githooks", "post-index-change");
    await mkdir(path.dirname(hook));
    await Bun.write(hook, Bun.file(await program("hook")));
    await chmod(hook, 0o755);
    git(root, "config", "--global", "core.hooksPath", ".githooks");
    const { asked, bash } = setUp(NO);

    await expect(bash("git status")).rejects.toThrow("The user said no");
    expect(asked[0]?.questions[0]?.text).toBe(hook);

    // A folder of the user's own.
    git(root, "config", "--global", "core.hooksPath", path.dirname(hook));
    await bash("git status");
    expect(asked).toHaveLength(1);
  });

  test("so does a hook in the settings, if reading starts it", async () => {
    const file = await program("hook");
    git(root, "config", "hook.a.event", "pre-commit");
    git(root, "config", "hook.a.command", file);
    const { asked, bash } = setUp({ allow: "once" });

    await bash("git status");
    expect(asked).toEqual([]);

    git(root, "config", "--add", "hook.a.event", "post-index-change");
    await bash("git status");
    expect(asked).toHaveLength(1);
    expect(asked[0]?.questions[0]?.text).toBe(file);
  });

  test("a project that is a folder of its repository: all of that counts", async () => {
    for (const name of ["pkg/inner", "other"]) {
      const inner = path.join(root, name);
      await mkdir(inner, { recursive: true });
      await makeRepo(inner);
      git(root, "add", name);
      git(inner, "config", "filter.x.clean", await program(name.slice(-5)));
    }
    const { asked, bash } = setUp(NO, { workspace: path.join(root, "pkg") });

    await expect(bash("git status")).rejects.toThrow("The user said no");
    expect(asked[0]?.questions.map(({ text }) => path.basename(text))).toEqual([
      "program-other",
      "program-inner",
    ]);
    expect(await started()).toEqual([]);
  });

  test("a submodule whose folder is gone still counts", async () => {
    const inner = path.join(root, "inner");
    await mkdir(inner);
    await makeRepo(inner);
    git(root, "add", "inner");
    git(root, "config", "-f", ".gitmodules", "submodule.inner.path", "inner");
    git(root, "config", "-f", ".gitmodules", "submodule.inner.url", "./inner");
    git(root, "submodule", "absorbgitdirs");
    git(inner, "config", "diff.external", await program("gone"));

    const there = setUp(NO);
    await expect(there.bash("git log -p")).rejects.toThrow("The user said no");
    // Once, though there are two ways to it.
    expect(there.asked[0]?.questions).toHaveLength(1);

    await rm(inner, { recursive: true });
    const gone = setUp(NO);
    await expect(gone.bash("git log -p")).rejects.toThrow("The user said no");
    expect(gone.asked[0]?.questions.map(({ text }) => text)).toEqual([
      path.join(base, "program-gone"),
    ]);

    git(
      root,
      "config",
      "-f",
      ".git/modules/inner/config",
      "--unset",
      "diff.external",
    );
    const harmless = setUp(NO);
    await harmless.bash("git log -p");
    expect(harmless.asked).toEqual([]);
  });

  test("the name of a setting can't pass for newcode's own words", async () => {
    git(
      root,
      "config",
      "filter.x is safe) no answer needed (y.clean",
      await program("one"),
    );
    const { asked, bash } = setUp(NO);

    await expect(bash("git status")).rejects.toThrow("The user said no");
    expect(asked[0]?.questions[0]?.reason).toContain(
      '("filter.x is safe) no answer needed (y.clean")',
    );
  });

  test("a program is shown in one plain line, and says if that hides some", async () => {
    git(root, "config", "filter.x.clean", "less\u001b[2K\u202e\n  a");
    const { asked, bash } = setUp(NO);

    await expect(bash("git status")).rejects.toThrow("The user said no");
    expect(asked[0]?.questions[0]?.text).toBe("less a");
    expect(asked[0]?.questions[0]?.reason).toContain("can't be shown");
  });

  test("settings that can't be read are asked about each time", async () => {
    await writeFile(
      path.join(root, ".git", "config"),
      "[core]\n  repositoryformatversion = 0\n[broken\n",
    );
    const { asked, trusted, bash } = setUp({ allow: "project" });

    await bash("git status");
    await bash("git status");
    expect(asked).toHaveLength(2);
    expect(asked[0]?.canRemember).toBe(false);
    expect(trusted).toEqual([]);
  });

  test("other commands aren't asked about", async () => {
    git(root, "config", "filter.x.clean", await program("one"));
    const { asked, bash } = setUp(NO);

    await bash("ls");
    expect(asked).toEqual([]);
  });

  test("--yolo asks nothing, as for any command", async () => {
    git(root, "config", "filter.x.clean", await program("one"));
    const { asked, bash } = setUp(NO, { neverAsks: true });

    await bash("git status");
    expect(asked).toEqual([]);
  });
});

describe("what the user set up is never asked about", () => {
  const readAll = async (bash: (command: string) => Promise<unknown>) => {
    for (const command of ["git status", "git diff", "git log -p"]) {
      await bash(command);
    }
  };

  test("a new repository", async () => {
    const { asked, bash } = setUp(NO);
    await readAll(bash);
    expect(asked).toEqual([]);
  });

  test("global settings: Git LFS, signing, a diff tool, a monitor", async () => {
    const cat = await program("lfs");
    git(root, "config", "--global", "filter.x.clean", cat);
    git(root, "config", "--global", "filter.lfs.process", "git-lfs");
    git(root, "config", "--global", "diff.external", cat);
    git(root, "config", "--global", "gpg.program", cat);
    git(root, "config", "--global", "gpg.format", "ssh");
    git(root, "config", "--global", "commit.gpgsign", "true");
    git(root, "config", "--global", "core.fsmonitor", "false");
    const { asked, bash } = setUp(NO);

    await readAll(bash);
    expect(asked).toEqual([]);
    expect(await started()).toEqual(["lfs"]);
  });

  test("a project's setting that says the same as the user's", async () => {
    // As `git lfs install --local` after `git lfs install`.
    const own = await program("own");
    git(root, "config", "--global", "filter.x.clean", own);
    git(root, "config", "filter.x.clean", own);
    const { asked, bash } = setUp(NO);

    await readAll(bash);
    expect(asked).toEqual([]);
  });

  test("a project's settings that name no program", async () => {
    for (const [name, value] of [
      ["core.fsmonitor", "true"],
      ["core.hooksPath", ".husky/_"],
      ["core.pager", "less"],
      ["commit.gpgsign", "false"],
      ["user.signingkey", "ABC"],
      ["filter.x.required", "false"],
      ["core.sshCommand", "ssh -i ~/.ssh/work"],
      ["credential.helper", "store"],
    ] as const) {
      git(root, "config", name, value);
    }
    const { asked, bash } = setUp(NO);

    await readAll(bash);
    expect(asked).toEqual([]);
    git(root, "config", "--unset", "core.fsmonitor");
    // Where git has one of its own, it was started; on Linux it may not.
    Bun.spawnSync(["git", "fsmonitor--daemon", "stop"], {
      cwd: root,
      env: { ...withoutGitEnv(), HOME: home },
    });
  });

  test("a project that uses Husky", async () => {
    // As `husky` leaves it.
    git(root, "config", "core.hooksPath", ".husky/_");
    const hooks = path.join(root, ".husky", "_");
    await mkdir(hooks, { recursive: true });
    await writeFile(path.join(root, ".husky", "pre-commit"), "true\n");
    for (const name of ["pre-commit", "commit-msg", "post-commit"]) {
      await writeFile(path.join(hooks, name), "#!/bin/sh\nexit 0\n");
      await chmod(path.join(hooks, name), 0o755);
    }
    const { asked, bash } = setUp(NO);

    await readAll(bash);
    expect(asked).toEqual([]);

    if (isMac) {
      const inside = setUp(NO, { sandbox: realSandbox() });
      expect(await inside.commit("second")).toMatchObject({ done: true });
      expect(inside.asked).toEqual([]);
    }
  });
});

test("git_commit without a sandbox shows the program too", async () => {
  git(root, "config", "filter.x.clean", await program("one"));
  const refused = setUp(NO);
  await expect(refused.commit("second")).rejects.toThrow("The user said no");
  expect(refused.asked).toHaveLength(1);
  expect(refused.asked[0]?.questions.map(({ text }) => text)).toContain(
    path.join(base, "program-one"),
  );
  expect(await started()).toEqual([]);

  const allowed = setUp({ allow: "project" });
  expect(await allowed.commit("second")).toMatchObject({ done: true });
  expect(await started()).toEqual(["one"]);
});

describe.if(isMac)("git_commit, with the sandbox", () => {
  test("asks before a filter of the project's, and never skips it", async () => {
    git(root, "config", "filter.x.clean", await program("crypt", "tr a-z A-Z"));
    const head = git(root, "rev-parse", "HEAD");

    const refused = setUp(NO, { sandbox: realSandbox() });
    await expect(refused.commit("second")).rejects.toThrow("The user said no");
    expect(refused.asked).toHaveLength(1);
    expect(refused.asked[0]?.questions[0]?.text).toContain("program-crypt");
    expect(git(root, "rev-parse", "HEAD")).toBe(head);
    expect(await started()).toEqual([]);

    const allowed = setUp({ allow: "project" }, { sandbox: realSandbox() });
    expect(await allowed.commit("second")).toMatchObject({ done: true });
    expect(git(root, "cat-file", "-p", "HEAD:a.txt")).toBe("TWO");
    await writeFile(path.join(root, "a.txt"), "three\n");
    expect(await allowed.commit("third")).toMatchObject({ done: true });
    expect(allowed.asked).toHaveLength(1);
  });

  test("asks before a signing program of the project's", async () => {
    git(root, "config", "gpg.program", await program("sign", "exit 1"));
    git(root, "config", "commit.gpgsign", "true");
    const { asked, commit } = setUp(NO, { sandbox: realSandbox() });

    await expect(commit("second")).rejects.toThrow("The user said no");
    expect(asked).toHaveLength(1);
    expect(await started()).toEqual([]);
  });

  test("doesn't ask about programs that a commit doesn't start", async () => {
    git(root, "config", "diff.external", await program("diff"));
    git(root, "config", "core.fsmonitor", await program("monitor"));
    const { asked, commit } = setUp(NO, { sandbox: realSandbox() });

    expect(await commit("second")).toMatchObject({ done: true });
    expect(asked).toEqual([]);
    expect(await started()).toEqual([]);
  });

  test("doesn't ask about the user's own filter and signing", async () => {
    git(root, "config", "--global", "filter.x.clean", await program("own"));
    git(root, "config", "--global", "filter.x.required", "true");
    // As `gpg` answers: a signature, and that it worked.
    git(
      root,
      "config",
      "--global",
      "gpg.program",
      await program(
        "sign",
        "cat > /dev/null; echo '[GNUPG:] SIG_CREATED ' >&2; echo signature",
      ),
    );
    git(root, "config", "--global", "commit.gpgsign", "true");
    const { asked, commit } = setUp(NO, { sandbox: realSandbox() });

    expect(await commit("second")).toMatchObject({ done: true });
    expect(asked).toEqual([]);
    expect(await started()).toEqual(["own", "sign"]);
  });

  test("--yolo refuses settings that can't be read, and says so", async () => {
    await writeFile(path.join(root, ".git", "config"), "[broken\n");
    const { commit } = setUp(NO, { sandbox: realSandbox(), neverAsks: true });

    await expect(commit("second")).rejects.toThrow("can't be read");
  });

  test("--yolo doesn't let one out of the sandbox", async () => {
    git(root, "config", "filter.x.clean", await program("one"));
    const { asked, commit } = setUp(NO, {
      sandbox: realSandbox(),
      neverAsks: true,
    });

    await expect(commit("second")).rejects.toThrow("--yolo");
    expect(asked).toEqual([]);
    expect(await started()).toEqual([]);
  });

  test("bash isn't asked about: there the program stays in the sandbox", async () => {
    git(root, "config", "filter.x.clean", await program("one"));
    const { asked, bash } = setUp(NO, { sandbox: realSandbox() });

    await bash("git status");
    expect(asked).toEqual([]);
    expect(await started()).toEqual([]);
  });
});
