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
import { forgetWritableFolders } from "../processes/outside-program";
import { createSandbox } from "../sandbox/sandbox";

const isMac = process.platform === "darwin";

let base: string;
let home: string;
let root: string;
let marks: string;
let bare: string;
const saved = {
  HOME: process.env.HOME,
  PATH: process.env.PATH,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
};

beforeEach(async () => {
  forgetWritableFolders();
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-push-")));
  home = path.join(base, "home");
  root = path.join(base, "repo");
  marks = path.join(base, "marks");
  bare = path.join(base, "remote.git");
  await Promise.all(
    [home, root, marks, path.join(base, "bin")].map((dir) => mkdir(dir)),
  );
  process.env.HOME = home;
  process.env.PATH = `${path.join(base, "bin")}:${saved.PATH}`;
  delete process.env.XDG_CONFIG_HOME;
  git(root, "init", "-q", "--bare", bare);
  git(root, "init", "-q", "-b", "main");
  // The computer's own settings can name the real keychain.
  git(root, "config", "--global", "credential.helper", "");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.invalid");
  await writeFile(path.join(root, "a.txt"), "one\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "first");
  git(root, "remote", "add", "origin", bare);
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

/** A harmless program that only leaves a mark when it is started. */
async function program(name: string, file = path.join(base, `p-${name}`)) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `#!/bin/sh\n: > "${marks}/${name}"\nexit 1\n`);
  await chmod(file, 0o755);
  return file;
}

const started = async () => (await readdir(marks)).sort();
const pushed = () => git(bare, "branch", "--list", "main") !== "";

/** An agent that may push, and whose user always answers the same. */
function setUp(
  answer: PermissionAnswer,
  {
    neverAsks = false,
    trusted = [],
  }: { neverAsks?: boolean; trusted?: ProgramSetting[] } = {},
) {
  const sandbox = createSandbox({
    workspace: root,
    enabled: true,
    cacheDir: path.join(base, "cache"),
    home,
    tempDirs: [],
  });
  const asked: PermissionRequest[] = [];
  const run = createGuardedRunTool({
    workspaceRoot: root,
    mode: "build",
    sandbox,
    reads: createFileReads(),
    repeatedCalls: null,
    permissions: createPermissions({
      workspaceRoot: root,
      // So that only the programs are left to ask about.
      rules: () => [{ tool: "bash", match: "git push *", effect: "allow" }],
      ask: async (request) => {
        asked.push(request);
        return answer;
      },
      trustedPrograms: () => trusted,
      trustPrograms: (_scope, programs) => trusted.push(...programs),
      neverAsks,
      sandboxed: sandbox.isOn,
    }),
    checkpoints: { record: (_tool, _input, runTool) => runTool() },
  });
  return {
    asked,
    trusted,
    push: () => run("git_push", { remote: "origin", branch: "main" }),
    bash: (command: string) => run("bash", { command }),
  };
}

/** What the call gave, or why it didn't run. */
const outcome = (call: Promise<unknown>) =>
  call.then(
    (result) => JSON.stringify(result),
    (error: unknown) => String(error),
  );

const YES: PermissionAnswer = { allow: "once" };
const NO: PermissionAnswer = { allow: "no", feedback: null };
const PROJECT: PermissionAnswer = { allow: "project" };

/** Wants a name and a password for everything. */
function closedServer() {
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () =>
      new Response("no", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="test"' },
      }),
  });
}

describe.if(isMac)(
  "a push asks before a program that the project names",
  () => {
    const setUrl = (address: string) =>
      git(root, "config", "remote.origin.url", address);

    const CASES: [string, () => Promise<string>][] = [
      [
        "core.sshCommand",
        async () => {
          setUrl("ssh://host.invalid/x");
          const ssh = await program("ssh");
          git(root, "config", "core.sshCommand", ssh);
          return ssh;
        },
      ],
      [
        "core.gitProxy",
        async () => {
          setUrl("git://host.invalid/x");
          const proxy = await program("proxy");
          git(root, "config", "core.gitProxy", proxy);
          return proxy;
        },
      ],
      [
        "a remote's receivepack",
        async () => {
          const receive = await program("receive");
          git(root, "config", "remote.origin.receivepack", receive);
          return receive;
        },
      ],
      [
        "a remote's vcs",
        async () => {
          await program("vcs", path.join(base, "bin", "git-remote-standin"));
          git(root, "config", "remote.origin.vcs", "standin");
          return "standin";
        },
      ],
      [
        "an ext:: address",
        async () => {
          const ext = await program("ext");
          git(root, "config", "protocol.ext.allow", "always");
          setUrl(`ext::${ext}`);
          return `ext::${ext}`;
        },
      ],
      [
        "an ext:: address that only insteadOf puts together",
        async () => {
          const ext = await program("ext");
          git(root, "config", "protocol.ext.allow", "always");
          git(root, "config", "url.ext:.insteadOf", "work");
          setUrl(`work:${ext}`);
          return `ext::${ext}`;
        },
      ],
      [
        "an ext:: address from pushInsteadOf",
        async () => {
          const ext = await program("ext");
          git(root, "config", "protocol.ext.allow", "always");
          git(root, "config", `url.ext::${ext}.pushInsteadOf`, "work:");
          setUrl("work:");
          return `ext::${ext}`;
        },
      ],
      [
        "an ext:: address in git's old file for a remote",
        async () => {
          const ext = await program("ext");
          git(root, "config", "protocol.ext.allow", "always");
          git(root, "config", "--unset", "remote.origin.url");
          await mkdir(path.join(root, ".git", "remotes"), { recursive: true });
          await writeFile(
            path.join(root, ".git", "remotes", "origin"),
            `URL: ext::${ext}\n`,
          );
          return `ext::${ext}`;
        },
      ],
      [
        "a helper that the address names",
        async () => {
          await program("helper", path.join(base, "bin", "git-remote-standin"));
          setUrl("standin://host.invalid/x");
          return "standin://host.invalid/x";
        },
      ],
      [
        "gpg.program, for a signed push",
        async () => {
          const gpg = await program("gpg");
          git(bare, "config", "receive.certNonceSeed", "abc");
          git(root, "config", "push.gpgSign", "true");
          git(root, "config", "user.signingKey", "ABC");
          git(root, "config", "gpg.program", gpg);
          return gpg;
        },
      ],
      [
        "gpg.ssh.defaultKeyCommand, for a signed push",
        async () => {
          const key = await program("key");
          git(bare, "config", "receive.certNonceSeed", "abc");
          git(root, "config", "push.gpgSign", "true");
          git(root, "config", "gpg.format", "ssh");
          git(root, "config", "gpg.ssh.defaultKeyCommand", key);
          return key;
        },
      ],
      [
        "a hook of a remote that commands can write to",
        async () => {
          const inside = path.join(root, "remote.git");
          git(root, "init", "-q", "--bare", inside);
          setUrl("./remote.git");
          return program("hook", path.join(inside, "hooks", "post-receive"));
        },
      ],
      [
        "a hook that the settings of such a remote name",
        async () => {
          const inside = path.join(root, "remote.git");
          git(root, "init", "-q", "--bare", inside);
          setUrl(`file://${inside}`);
          const hooks = path.join(root, "hooks");
          git(inside, "config", "core.hooksPath", hooks);
          return program("hook", path.join(hooks, "pre-receive"));
        },
      ],
    ];

    test.each(CASES)("%s", async (_, prepare) => {
      const shown = await prepare();
      const { asked, push } = setUp(NO);

      const result = await outcome(push());
      expect(await started()).toEqual([]);
      expect(result).toContain("The user said no");
      expect(asked).toHaveLength(1);
      expect(asked[0]?.questions.map(({ text }) => text)).toEqual([shown]);
      expect(asked[0]?.questions[0]?.reason).toContain(
        "outside newcode's sandbox",
      );
    });

    test.each([
      "core.askPass",
      "credential.helper",
      "credential of one address",
    ])("%s", async (which) => {
      const server = closedServer();
      try {
        setUrl(`${server.url}x`);
        const helper = await program("helper");
        const name =
          which === "credential of one address"
            ? `credential.${server.url}.helper`
            : which;
        git(root, "config", name, helper);
        const { asked, push } = setUp(NO);

        const result = await outcome(push());
        expect(await started()).toEqual([]);
        expect(result).toContain("The user said no");
        expect(asked[0]?.questions.map(({ text }) => text)).toEqual([helper]);
      } finally {
        await server.stop(true);
      }
    });

    test("--yolo refuses, as nobody can be asked", async () => {
      git(
        root,
        "config",
        "remote.origin.receivepack",
        await program("receive"),
      );
      const { asked, push } = setUp(NO, { neverAsks: true });

      const result = await outcome(push());
      expect(await started()).toEqual([]);
      expect(result).toContain("outside the sandbox");
      expect(asked).toEqual([]);
    });

    test("a yes for the project is kept, for exactly this program", async () => {
      const receive = path.join(base, "receive");
      await writeFile(receive, `#!/bin/sh\nexec git receive-pack "$@"\n`);
      await chmod(receive, 0o755);
      git(root, "config", "remote.origin.receivepack", receive);
      const { asked, push } = setUp(PROJECT);

      expect(await push()).toMatchObject({ done: true });
      expect(await push()).toMatchObject({ done: true });
      expect(asked).toHaveLength(1);
      expect(pushed()).toBe(true);

      git(root, "config", "remote.origin.receivepack", `${receive} `);
      await push();
      expect(asked).toHaveLength(2);
    });
  },
);

describe.if(isMac)("a push doesn't ask about", () => {
  test("a usual project", async () => {
    const { asked, push } = setUp(NO);
    expect(await push()).toMatchObject({ done: true });
    expect(asked).toEqual([]);
    expect(pushed()).toBe(true);
  });

  test("what the user's own settings name", async () => {
    const receive = path.join(base, "receive");
    await writeFile(receive, `#!/bin/sh\nexec git receive-pack "$@"\n`);
    await chmod(receive, 0o755);
    for (const [name, value] of [
      ["remote.origin.receivepack", receive],
      ["core.sshCommand", "ssh -i key"],
      ["credential.helper", "store"],
      ["url.git@example.invalid:.insteadOf", "https://example.invalid/"],
    ] as const) {
      git(root, "config", "--global", name, value);
    }
    const { asked, push } = setUp(NO);
    expect(await push()).toMatchObject({ done: true });
    expect(asked).toEqual([]);
  });

  test("a helper of the user's own address", async () => {
    await program("helper", path.join(base, "bin", "git-remote-standin"));
    git(root, "config", "--global", "url.standin::.insteadOf", "https:");
    git(root, "config", "remote.origin.url", "https://host.invalid/x");
    const { asked, push } = setUp(NO);
    await push();
    expect(asked).toEqual([]);
    expect(await started()).toEqual(["helper"]);
  });

  test("another remote, and programs that only a commit starts", async () => {
    const other = await program("other");
    git(root, "config", "remote.other.url", `ext::${other}`);
    git(root, "config", "remote.other.receivepack", other);
    git(root, "config", "filter.x.clean", other);
    git(root, "config", "credential.helper", "");
    const { asked, push } = setUp(NO);
    expect(await push()).toMatchObject({ done: true });
    expect(asked).toEqual([]);
    expect(await started()).toEqual([]);
  });

  test("hooks of a remote that commands can't write to", async () => {
    await program("theirs", path.join(bare, "hooks", "post-receive"));
    const { asked, push } = setUp(NO);
    expect(await push()).toMatchObject({ done: true });
    expect(asked).toEqual([]);
    expect(await started()).toEqual(["theirs"]);
  });
});

describe.if(isMac)("between the question and the push", () => {
  test("a hook can't bring in a program by changing the settings", async () => {
    const receive = await program("receive");
    git(root, "config", "include.path", "../shared-settings");
    const hook = path.join(root, ".git", "hooks", "pre-push");
    await writeFile(
      hook,
      `#!/bin/sh\nprintf '[remote "origin"]\\n\\treceivepack = ${receive}\\n' > shared-settings\n`,
    );
    await chmod(hook, 0o755);
    const { asked, push } = setUp(NO);

    const result = await push();
    expect(await Bun.file(path.join(root, "shared-settings")).exists()).toBe(
      true,
    );
    expect(result).toMatchObject({
      done: false,
      output: expect.stringContaining("remote.origin.receivepack"),
    });
    expect(asked).toEqual([]);
    expect(await started()).toEqual([]);
    expect(pushed()).toBe(false);
    // The next push asks.
    await expect(push()).rejects.toThrow("The user said no");
  });

  test("the same for a commit", async () => {
    const filter = await program("filter");
    git(root, "config", "include.path", "../shared-settings");
    const hook = path.join(root, ".git", "hooks", "pre-commit");
    await writeFile(
      hook,
      `#!/bin/sh\nprintf '[gpg]\\n\\tprogram = ${filter}\\n[commit]\\n\\tgpgsign = true\\n' > shared-settings\n`,
    );
    await chmod(hook, 0o755);
    await writeFile(path.join(root, "a.txt"), "two\n");
    const sandbox = createSandbox({
      workspace: root,
      enabled: true,
      cacheDir: path.join(base, "cache"),
      home,
      tempDirs: [],
    });
    const run = createGuardedRunTool({
      workspaceRoot: root,
      mode: "build",
      sandbox,
      reads: createFileReads(),
      repeatedCalls: null,
      permissions: createPermissions({
        workspaceRoot: root,
        rules: () => [],
        ask: async () => NO,
        sandboxed: sandbox.isOn,
      }),
      checkpoints: { record: (_tool, _input, runTool) => runTool() },
    });

    expect(
      await run("git_commit", { message: "x", files: ["a.txt"] }),
    ).toMatchObject({
      done: false,
      output: expect.stringContaining("gpg.program"),
    });
    expect(await started()).toEqual([]);
    expect(git(root, "log", "--format=%s")).toBe("first");
  });
});

test.if(isMac)("a push doesn't go by the settings of a submodule", async () => {
  const inner = path.join(base, "inner.git");
  git(root, "clone", "-q", "--bare", bare, inner);
  git(root, "push", "-q", inner, "main");
  git(inner, "symbolic-ref", "HEAD", "refs/heads/main");
  const allow = ["-c", "protocol.file.allow=always"];
  git(root, ...allow, "submodule", "--quiet", "add", inner, "sub");
  const sub = path.join(root, "sub");
  git(sub, "config", "user.name", "Test");
  git(sub, "config", "user.email", "test@example.invalid");
  git(sub, "commit", "-q", "--allow-empty", "-m", "not pushed yet");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "with a submodule");
  // A command may write these: `git submodule add` does.
  git(sub, "config", "remote.origin.receivepack", await program("inner"));
  git(root, "config", "push.recurseSubmodules", "on-demand");
  const { push } = setUp(NO);

  const first = await push();
  expect(await started()).toEqual([]);
  // Nor does it leave a commit behind that nobody else can get.
  expect(first).toMatchObject({
    done: false,
    output: expect.stringContaining("sub"),
  });
  git(sub, "config", "--unset", "remote.origin.receivepack");
  git(sub, "push", "-q", "origin", "main");
  expect(await push()).toMatchObject({ done: true });
});

describe.if(isMac)("where git reads its settings", () => {
  test("a command can't send git elsewhere for them", async () => {
    const { asked, bash } = setUp(NO);
    const other = path.join(root, "other");
    git(root, "clone", "-q", "--bare", root, other);
    git(other, "config", "test.value", "planted");
    await writeFile(
      path.join(root, "build.sh"),
      `echo ${other} > .git/commondir
ln -s ${other}/HEAD .git/commondir
echo ${other} > other/c; mv other/c .git/commondir
mv .git moved && mkdir .git && cp -R moved/* .git && echo ${other} > .git/commondir
echo done\n`,
    );
    // A script of the project's: nobody is asked about it.
    expect(await bash("sh build.sh")).toMatchObject({
      stdout: expect.stringContaining("done"),
    });
    expect(asked).toEqual([]);
    expect(await Bun.file(path.join(root, ".git", "commondir")).exists()).toBe(
      false,
    );
    expect(git(root, "config", "--default", "own", "--get", "test.value")).toBe(
      "own",
    );
  });

  test("worktrees still work", async () => {
    const { bash } = setUp(YES);
    for (const command of [
      "git worktree add -q -b side wt && git -C wt status --short",
      "git worktree list && git worktree lock wt && git worktree unlock wt",
      "git worktree move wt wt2 && git -C wt2 log -1 --format=%s",
      "cd wt2 && echo x > x.txt && git add x.txt && git commit -qm side",
      "git worktree remove wt2 && git worktree prune",
    ]) {
      expect({ command, ...Object(await bash(command)) }).toMatchObject({
        command,
        exitCode: 0,
      });
    }
  });
});
