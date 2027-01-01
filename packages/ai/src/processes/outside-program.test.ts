import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { openCheckpoints } from "../checkpoints/checkpoints";
import { createFileReads } from "../edits/file-reads";
import { createPermissions } from "../permissions/permissions";
import { discoverProjectContext } from "../project-context/discover";
import { createSandbox } from "../sandbox/sandbox";
import { gitCommit, gitPush } from "../tools/git-tools";
import { createGuardedRunTool } from "../tools/run-tool";
import { gitDiff, gitStatus } from "../tools/runners";
import { stopLeftovers } from "./leftovers";
import { forgetWritableFolders, outsideProgram } from "./outside-program";

const isMac = process.platform === "darwin";

let base: string;
let project: string;
let venv: string;
let safe: string;
let marks: string;
let home: string;
const saved = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
};
const realGit = Bun.which("git") ?? "";

beforeEach(async () => {
  forgetWritableFolders();
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-out-")));
  project = path.join(base, "project");
  venv = path.join(project, ".venv", "bin");
  safe = path.join(base, "safe");
  marks = path.join(base, "marks");
  home = path.join(base, "home");
  for (const folder of [venv, safe, marks, home, path.join(base, "t")]) {
    await mkdir(folder, { recursive: true });
  }
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  await writeFile(path.join(project, ".gitignore"), ".venv\n");
  await writeFile(path.join(project, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  await writeFile(path.join(project, "a.txt"), "two\n");
  // An active Python environment: its folder is the first on the PATH.
  process.env.PATH = `${venv}:${safe}:${saved.PATH}`;
  for (const name of ["git", "ps", "ssh", "bash", "xcode-select"]) {
    await standIn(venv, name);
  }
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

function git(...args: string[]): string {
  const result = Bun.spawnSync([realGit, ...args], {
    cwd: project,
    env: { ...withoutGitEnv(), HOME: home, PATH: saved.PATH },
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

/**
 * A harmless program that leaves a mark and then does the work. The sandbox
 * lets nothing write to `marks`, so a mark means that it ran outside.
 */
async function standIn(folder: string, name: string, script?: string) {
  const file = path.join(folder, name);
  const real = Bun.which(name, { PATH: saved.PATH ?? "" });
  await writeFile(
    file,
    `#!/bin/sh\n(: > "${marks}/${name}") 2>/dev/null\n${script ?? `exec "${real}" "$@"`}\n`,
  );
  await chmod(file, 0o755);
  return file;
}

const started = async () => (await readdir(marks)).sort();

const sandboxOf = (workspace = project) =>
  createSandbox({
    workspace,
    enabled: true,
    cacheDir: path.join(base, "cache"),
    home,
    tempDirs: [path.join(base, "t")],
  });

/** An agent whose user says yes to everything. */
function agent() {
  const sandbox = sandboxOf();
  return createGuardedRunTool({
    workspaceRoot: project,
    mode: "build",
    sandbox,
    getPassEnv: () => [],
    reads: createFileReads(),
    repeatedCalls: null,
    permissions: createPermissions({
      workspaceRoot: project,
      rules: () => [],
      ask: async () => ({ allow: "once" }),
      sandboxed: sandbox.isOn,
    }),
    checkpoints: { record: (_tool, _input, runTool) => runTool() },
  });
}

describe("a program that commands could have put there never runs outside the sandbox", () => {
  test("git_status and git_diff", async () => {
    sandboxOf();
    expect((await gitStatus(project, {})).unstaged).toEqual(["a.txt"]);
    expect((await gitDiff(project, { staged: false })).diff).toContain("+two");
    expect(await started()).toEqual([]);
  });

  test("the look at a project", async () => {
    sandboxOf();
    const { environment } = await discoverProjectContext({
      workspaceRoot: project,
      homeDir: home,
    });
    expect(environment.git?.branch).toBe("main");
    expect(await started()).toEqual([]);
  });

  test("/undo", async () => {
    sandboxOf();
    const checkpoints = openCheckpoints({
      workspaceRoot: project,
      sessionId: "session",
      dir: path.join(base, "checkpoints"),
    });
    try {
      checkpoints.beginTurn("Change a");
      await checkpoints.record("bash", { command: "true" }, () =>
        writeFile(path.join(project, "a.txt"), "three\n"),
      );
      await checkpoints.undo();
    } finally {
      checkpoints.close();
    }
    expect(await Bun.file(path.join(project, "a.txt")).text()).toBe("two\n");
    expect(await started()).toEqual([]);
  });

  test("the look at which processes run", async () => {
    sandboxOf();
    await stopLeftovers(path.join(base, "processes"));
    await mkdir(path.join(base, "processes"), { recursive: true });
    await writeFile(path.join(base, "processes", "1.json"), "{}");
    await stopLeftovers(path.join(base, "processes"));
    expect(await started()).toEqual([]);
  });

  test.if(isMac)("a commit, with the questions before it", async () => {
    const run = agent();
    expect(
      await run("git_commit", { message: "second", all: true }),
    ).toMatchObject({ done: true });
    expect(git("log", "-1", "--format=%s")).toBe("second");
    expect(await started()).toEqual([]);
  });

  test.if(isMac)("the look at git's history before a command", async () => {
    await writeFile(path.join(project, ".env"), "KEY=stand-in\n");
    const sandbox = sandboxOf();
    await createPermissions({
      workspaceRoot: project,
      rules: () => [],
      ask: async () => ({ allow: "no", feedback: null }),
      sandboxed: sandbox.isOn,
    }).check("bash", { command: "git log -p" });
    expect(await started()).toEqual([]);
  });

  test.if(isMac)("the look for secrets before a command", async () => {
    await writeFile(path.join(project, ".env"), "KEY=stand-in\n");
    const sandbox = sandboxOf();
    if (!sandbox.isOn) {
      throw new Error(sandbox.reason);
    }
    await sandbox.wrap(["true"], {});
    expect(await started()).toEqual([]);
  });

  test.if(isMac)("a command that the user let out", async () => {
    const run = agent();
    const ran = await run("bash", {
      command: "git log -1 --format=%s",
      outsideSandbox: "to test it",
    });
    expect(ran).toMatchObject({ exitCode: 0, stdout: "first\n" });
    expect(await started()).toEqual([]);
  });
});

// Git keeps the user's PATH for its helpers when there is no sandbox (ADR-0017),
// so this guarantee — helpers from safe folders only — is a sandbox-on one.
test.if(isMac)(
  "git outside starts its own helpers from safe folders only",
  async () => {
    const remote = path.join(base, "remote.git");
    git("init", "-q", "--bare", remote);
    git("remote", "add", "origin", `ssh://host.invalid${remote}`);
    // Runs here what it is asked to run on the other computer.
    await standIn(safe, "ssh", 'for last; do :; done\nexec sh -c "$last"');
    await writeFile(
      path.join(venv, "ssh"),
      `#!/bin/sh\n: > "${marks}/wrong-ssh"\nexit 1\n`,
    );
    const pushed = await gitPush(
      project,
      { remote: "origin", branch: "main" },
      { sandbox: sandboxOf() },
    );
    expect(pushed).toMatchObject({ done: true });
    expect(await started()).toEqual(isMac ? ["ssh"] : expect.anything());
  },
);

test.if(isMac)("commands in the sandbox keep the user's PATH", async () => {
  await standIn(venv, "python", 'echo "of the environment"');
  const run = agent();
  expect(await run("bash", { command: "python; git --version" })).toMatchObject(
    { exitCode: 0, stdout: expect.stringContaining("of the environment") },
  );
  expect(await run("bash", { command: "command -v git" })).toMatchObject({
    stdout: `${path.join(venv, "git")}\n`,
  });
  expect(await started()).toEqual([]);
});

describe("what counts as a folder that commands can write to", () => {
  const find = (PATH: string) => outsideProgram(["tool"], { PATH }).argv[0];

  test("the project, temporary folders and caches, also through links", async () => {
    sandboxOf();
    const cache = path.join(base, "cache", "bin");
    const temporary = path.join(base, "t", "bin");
    const linked = path.join(base, "linked");
    for (const folder of [cache, temporary]) {
      // The cache's parent exists only where the sandbox made it (macOS).
      await mkdir(folder, { recursive: true });
    }
    await symlink(venv, linked);
    for (const folder of [venv, cache, temporary]) {
      await standIn(folder, "tool", "");
    }
    const good = await standIn(safe, "tool", "");

    const unsafe = [venv, cache, temporary, linked];
    const ran = outsideProgram(["tool", "x"], {
      PATH: [...unsafe, safe].join(":"),
      KEEP: "1",
    });
    expect(ran).toEqual({ argv: [good, "x"], env: { PATH: safe, KEEP: "1" } });
  });

  test("a link that leads through the project on its way", async () => {
    sandboxOf();
    const good = await standIn(safe, "tool", "");
    await mkdir(path.join(base, "other"));
    await symlink(good, path.join(project, "hop"));
    await symlink(path.join(project, "hop"), path.join(base, "other", "tool"));
    expect(find(`${path.join(base, "other")}:${safe}`)).toBe(good);
  });

  test("another spelling of the project's folder", async () => {
    sandboxOf();
    await standIn(venv, "tool", "");
    const good = await standIn(safe, "tool", "");
    const spelled = [
      `${safe}/../project/.venv/bin`,
      venv.replace("/project/", "/PROJECT/"),
    ];
    expect(find([...spelled, safe].join(":"))).toBe(good);
  });

  test("entries without a full path, and empty ones", async () => {
    sandboxOf();
    const good = await standIn(safe, "tool", "");
    const { env } = outsideProgram(["tool"], {
      PATH: `:.:.venv/bin::${safe}:`,
    });
    expect(env.PATH).toBe(path.dirname(good));
  });
});

test("without a safe one it says so, and starts nothing", async () => {
  sandboxOf();
  process.env.PATH = `${venv}:.`;
  const found = gitStatus(project, {});
  await expect(found).rejects.toThrow("git");
  await expect(found).rejects.toThrow(
    "only in folders that commands can write to",
  );
  await expect(
    gitCommit(project, { message: "x", all: true }, { sandbox: sandboxOf() }),
  ).rejects.toThrow("only in folders that commands can write to");
  expect(await started()).toEqual([]);
});
