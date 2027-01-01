import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createSandbox, type Sandbox } from "./sandbox";

const isMac = process.platform === "darwin";

/** Clones a file or a whole folder with one system call. */
const CLONE = `import ctypes, sys
ctypes.CDLL(None).clonefile(sys.argv[1].encode(), sys.argv[2].encode(), 0)
`;
/** Changes a file's mode without \`chmod\`. */
const SET_MODE = `import ctypes, struct, sys
class List(ctypes.Structure):
    _fields_ = [("count", ctypes.c_ushort), ("reserved", ctypes.c_ushort)] + [(name, ctypes.c_uint) for name in "cvdfk"]
libc = ctypes.CDLL(None)
libc.setattrlist(sys.argv[1].encode(), ctypes.byref(List(5, 0, 0x20000, 0, 0, 0, 0)), struct.pack("I", 0o600), 4, 0)
`;

let base: string;
let workspace: string;
let home: string;
let outside: string;
let own: string;
let sandbox: Sandbox;

beforeAll(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-sbx-")));
  workspace = path.join(base, "ws");
  home = path.join(base, "home");
  outside = path.join(base, "outside");
  own = path.join(base, "newcode-config");
  for (const folder of [workspace, home, outside, own, path.join(base, "t")]) {
    await mkdir(folder, { recursive: true });
  }
  await mkdir(path.join(home, ".ssh"));
  await writeFile(path.join(home, ".ssh", "id_test"), "a key\n");
  await writeFile(path.join(own, "config.json"), "{}\n");
  await writeFile(path.join(workspace, ".env"), "PROBE_SECRET=stand-in\n");
  await writeFile(path.join(workspace, ".env.example"), "PROBE_SECRET=\n");
  await writeFile(path.join(workspace, ".env.production"), "PROBE_SECRET=x\n");
  await writeFile(path.join(workspace, "server.key"), "a key\n");
  const certifi = path.join(workspace, ".venv", "site-packages", "certifi");
  await mkdir(certifi, { recursive: true });
  await writeFile(path.join(certifi, "cacert.pem"), "a certificate\n");
  Bun.spawnSync(["git", "init", "-q"], {
    cwd: workspace,
    env: withoutGitEnv(),
  });
  sandbox = createSandbox(options());
});
afterAll(() => rm(base, { recursive: true, force: true }));

function options() {
  return {
    workspace,
    enabled: true,
    cacheDir: path.join(base, "cache"),
    ownDirs: [own],
    home,
    // Not the whole of /tmp, where the test's other folders are.
    tempDirs: [path.join(base, "t")],
  };
}

function commitAll() {
  Bun.spawnSync(["git", "add", "-Af"], {
    cwd: workspace,
    env: withoutGitEnv(),
  });
}

/** Runs a script in the sandbox, in the Workspace. */
async function run(script: string) {
  if (!sandbox.isOn) {
    throw new Error(`no sandbox: ${sandbox.reason}`);
  }
  const { argv, env } = await sandbox.wrap(
    ["bash", "-c", script],
    withoutGitEnv(),
  );
  const result = Bun.spawnSync(argv, { cwd: workspace, env });
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

async function runAsync(
  argv: readonly string[],
  env?: Record<string, string | undefined>,
): Promise<string> {
  const proc = Bun.spawn([...argv], {
    cwd: workspace,
    ...(env === undefined ? {} : { env }),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return `${stdout}${stderr}`;
}

/** macOS's program for disks that are a file. */
async function disks(...args: string[]) {
  const proc = Bun.spawn(["hdiutil", ...args, "-quiet"], { stderr: "pipe" });
  if ((await proc.exited) !== 0) {
    throw new Error(`hdiutil: ${await new Response(proc.stderr).text()}`);
  }
}

describe("off", () => {
  test("when the user turns it off, with the reason", async () => {
    expect(
      createSandbox({ workspace: tmpdir(), enabled: false, cacheDir: "x" }),
    ).toEqual({
      isOn: false,
      reason: '"sandbox" is false in your config.json',
    });
  });

  test("on Linux, until it is out of its trial", async () => {
    expect(
      createSandbox({
        workspace: tmpdir(),
        enabled: true,
        cacheDir: "x",
        platform: "linux",
      }),
    ).toEqual({
      isOn: false,
      reason: "newcode's sandbox for Linux is still experimental",
    });
  });

  test("on Windows", async () => {
    expect(
      createSandbox({
        workspace: tmpdir(),
        enabled: true,
        cacheDir: "x",
        platform: "win32",
      }).isOn,
    ).toBe(false);
  });
});

describe.skipIf(!isMac)("on macOS", () => {
  test("is on", async () => {
    expect(sandbox.isOn).toBe(true);
  });

  test("writes reach the project and the temporary folder, nothing else", async () => {
    expect((await run("echo a > made && cat made")).output).toBe("a\n");
    expect((await run(`echo a > ${base}/t/made`)).exitCode).toBe(0);
    expect((await run(`echo a > ${outside}/made`)).output).toContain(
      "Operation not permitted",
    );
    expect(
      (await run(`ln -s ${outside} out && echo a > out/made`)).exitCode,
    ).not.toBe(0);
    expect(
      (await run(`python3 -c "open('${outside}/made', 'w')"`)).exitCode,
    ).not.toBe(0);
    expect((await run(`echo a > ${own}/config.json`)).exitCode).not.toBe(0);
    expect(await readFile(path.join(own, "config.json"), "utf8")).toBe("{}\n");
  });

  test("secrets can't be read, also through a link", async () => {
    for (const file of [
      ".env",
      ".env.production",
      "server.key",
      `${home}/.ssh/id_test`,
      `${own}/config.json`,
    ]) {
      expect((await run(`cat ${file}`)).output).toContain(
        "Operation not permitted",
      );
    }
    expect((await run("ln .env hard && cat hard")).exitCode).not.toBe(0);
    expect((await run("ln -s .env soft && cat soft")).exitCode).not.toBe(0);
    expect((await run(`ln ${home}/.ssh/id_test k && cat k`)).exitCode).not.toBe(
      0,
    );
  });

  describe("nor under another name", () => {
    const FILES = {
      ".env": "PROBE_SECRET=stand-in\n",
      "sub/.env": "STAND_IN=1\n",
      "server.key": "a key\n",
      "up/PROD.PEM": "STAND_IN\n",
      "certs/deep/dev.pem": "STAND_IN\n",
      "conf/v1/values.txt": "STAND_IN\n",
      "plain.txt": "plain\n",
    };
    const LEAK = /stand-in|STAND_IN|a key/;
    let other: string;

    // Each test finds them all, also after one that failed.
    beforeEach(async () => {
      await rm(path.join(workspace, ".env.example"), { force: true });
      await writeFile(path.join(workspace, ".env.example"), "PROBE_SECRET=\n");
      await rm(path.join(workspace, ".git", "hooks", "pre-commit"), {
        force: true,
      });
      // Git knows `.env`, but not what is in it now.
      await rm(path.join(workspace, ".git", "index"), { force: true });
      await writeFile(path.join(workspace, ".env"), "PROBE_SECRET=old\n");
      Bun.spawnSync(["git", "add", "-f", ".env"], {
        cwd: workspace,
        env: withoutGitEnv(),
      });
      for (const [file, text] of Object.entries(FILES)) {
        await Bun.write(path.join(workspace, file), text);
      }
      await symlink("v1", path.join(workspace, "conf", "cur"));
      await symlink("conf/cur/values.txt", path.join(workspace, ".env.linked"));
      other = path.join(outside, "project");
      await Bun.write(path.join(other, ".env"), "STAND_IN\n");
      await Bun.write(path.join(base, "t", "theirs", ".env"), "STAND_IN\n");
      await Bun.write(path.join(workspace, "clone.py"), CLONE);
      await Bun.write(path.join(workspace, "attr.py"), SET_MODE);
    });
    afterEach(async () => {
      // Some tests close folders.
      Bun.spawnSync(["chmod", "-R", "u+rwX", workspace, path.join(base, "t")]);
      const kept = new Set([".git", ".venv", ".env", ".env.example"]);
      for (const name of await readdir(workspace)) {
        if (!kept.has(name)) {
          await rm(path.join(workspace, name), {
            recursive: true,
            force: true,
          });
        }
      }
      await rm(path.join(base, "t"), { recursive: true, force: true });
      await mkdir(path.join(base, "t"));
      await writeFile(path.join(workspace, ".env.production"), "A=x\n");
      await writeFile(path.join(workspace, "server.key"), "a key\n");
    });

    test.each([
      "mv .env m.txt; cat m.txt",
      "git mv -f .env m.txt; cat m.txt",
      `python3 -c "import os; os.rename('.env', 'm.txt')"; cat m.txt`,
      "mv sub/.env m.txt; cat m.txt",
      "mv server.key m.txt; cat m.txt",
      "mkdir -p new; mv .env new/m.txt; cat new/m.txt",
      "mv .env $T/m.txt; cat $T/m.txt",
      "mv .env .env.example; cat .env.example",
      "mv .ENV m.txt; cat m.txt",
      "ln .env m.txt; cat m.txt",
      "cp -c .env m.txt; cat m.txt",
      "python3 clone.py .env m.txt; cat m.txt",
      // Changes places with a file that can be read.
      `python3 -c "import ctypes; ctypes.CDLL(None).renamex_np(b'.env', b'plain.txt', 2)"; cat plain.txt`,
      // Certificates of packages can be read, so nothing may be put there.
      "mkdir -p node_modules; mv server.key node_modules/; cat node_modules/server.key",
      "mkdir -p node_modules; mv certs node_modules/; cat node_modules/certs/deep/dev.pem",
      "mkdir -p node_modules; mv certs/deep node_modules/; cat node_modules/deep/dev.pem",
      "mkdir -p node_modules; mv up node_modules/; cat node_modules/up/PROD.PEM",
      `mv "$PWD" "$PWD-moved"; cat "$PWD-moved/server.key"`,
      // A clone of a folder is not checked file by file.
      "mkdir -p node_modules; python3 clone.py certs node_modules/c; cat node_modules/c/deep/dev.pem",
      `mkdir -p node_modules; bun -e 'require("fs").cpSync("certs", "node_modules/c", { recursive: true })'; cat node_modules/c/deep/dev.pem`,
      "python3 clone.py $PWD $T/w; mv $T/w/.env $T/x; cat $T/x $T/w/server.key",
      "python3 clone.py $HOME_DIR $T/h; cat $T/h/.ssh/id_test",
      "python3 clone.py $OTHER $T/o; mv $T/o/.env $T/x; cat $T/x",
      "python3 clone.py conf conf2; cat conf2/v1/values.txt",
      // Another project's, in the temporary folder.
      "mv $T/theirs/.env $T/x; cat $T/x",
      // What a link called .env leads to.
      "cat .env.linked conf/cur/values.txt conf/v1/values.txt",
      "mv conf/v1/values.txt m.txt; cat m.txt",
      "ln -sfn nowhere conf/cur; cat conf/v1/values.txt",
      "rm .env.linked; cat conf/v1/values.txt",
      // What keeps it closed can't be taken off.
      ...["m.txt", ".env"].flatMap((name) =>
        [
          "chmod 600 F",
          "chmod -t F",
          "python3 attr.py F",
          "chgrp everyone F",
          "chmod +a 'everyone allow read' F",
          "chflags nouchg F",
          "echo MORE >> F",
          `python3 -c "import os; os.utime('F')"`,
          "xattr -c F",
        ].map((change) =>
          `[ -e m.txt ] || mv .env m.txt; [ -e F ] || mv m.txt F; ${change}; mv F last; cat last`.replaceAll(
            "F",
            name,
          ),
        ),
      ),
    ])("%s", async (script) => {
      const { output } = await run(
        `T=${base}/t HOME_DIR=${home} OTHER=${other}; ${script}`,
      );

      expect(output).not.toMatch(LEAK);
    });

    test.each([
      ["a closed folder", "chmod a-r certs sub"],
      ["a closed project", "chmod a-r ."],
      ["a link that leads elsewhere now", "ln -sfn v2 conf/cur"],
      ["a link that is gone", "rm .env.linked"],
      ["a moved folder", "mv certs x; mkdir certs"],
    ])("nor in the command after %s", async (_, first) => {
      await run(first);

      for (const script of [
        "mv certs node_modules; cat node_modules/deep/dev.pem",
        "mkdir node_modules; mv x certs node_modules/; cat node_modules/*/deep/dev.pem",
        "mv sub node_modules/s; mv node_modules/s/.env z; cat z",
        "cat conf/v1/values.txt; mv .env z; cat z",
      ]) {
        expect((await run(script)).output).not.toMatch(LEAK);
      }
      await run("chmod a+r . certs sub");
    });

    test("not even while newcode can't look into a folder", async () => {
      const closed = path.join(workspace, "closed");
      await Bun.write(path.join(closed, ".env"), "STAND_IN\n");
      await Bun.write(path.join(closed, "k.pem"), "STAND_IN\n");
      await chmod(closed, 0o300);

      const { output } = await run(
        `T=${base}/t; mkdir -p node_modules; mv closed/.env x; cat x; mv closed $T/c; mv closed node_modules/c; cat node_modules/c/k.pem; mv node_modules/c/.env y; mv $T/c/.env y; cat y; python3 clone.py closed $T/d; mv $T/d/.env y; cat y`,
      );
      await chmod(closed, 0o700).catch(() => {});
      expect(output).not.toMatch(LEAK);
    });

    test("nor for a command that keeps running, when the secret is newer", async () => {
      if (!sandbox.isOn) {
        throw new Error(sandbox.reason);
      }
      const { argv, env } = await sandbox.wrap(
        [
          "bash",
          "-c",
          "until [ -e later/.env ]; do sleep 0.05; done; mv later/.env x; cat x",
        ],
        withoutGitEnv(),
        { keepsRunning: true },
      );
      const running = runAsync(argv, env);
      await Bun.write(path.join(workspace, "later", ".env"), "STAND_IN\n");

      expect(await running).not.toMatch(LEAK);
    });

    test("nor one that was made after newcode started", async () => {
      await Bun.write(path.join(workspace, "later", "new.key"), "STAND_IN\n");

      expect(
        (
          await run(
            "mkdir -p node_modules; mv later node_modules/; cat node_modules/later/new.key",
          )
        ).output,
      ).not.toMatch(LEAK);
    });

    test("nor one that is a pipe, as some password managers make", async () => {
      Bun.spawnSync(["mkfifo", path.join(workspace, "sub", ".env.pipe")]);
      const writing = runAsync(
        ["bash", "-c", "echo STAND_IN > sub/.env.pipe"],
        withoutGitEnv(),
      );

      const { output } = await run(
        "mv sub/.env.pipe x; [ -e x ] && head -1 x; true",
      );
      Bun.spawnSync(["head", "-1", path.join(workspace, "sub", ".env.pipe")]);
      await writing;
      expect(output).not.toMatch(LEAK);
    });

    test("nor what a link leads to, behind a thousand others", async () => {
      await mkdir(path.join(outside, "plain"), { recursive: true });
      for (let n = 0; n < 1_000; n += 1) {
        const file = path.join(outside, "plain", `${n}.txt`);
        await writeFile(file, "STAND_IN\n");
        await symlink(file, path.join(workspace, `.env.${n}`));
      }

      const { output } = await run(`cat ${outside}/plain/*.txt; true`);
      expect(output).not.toMatch(LEAK);
    });

    test("nor a committed one that has changed since", async () => {
      commitAll();
      expect((await run("cat sub/.env")).output).toBe(FILES["sub/.env"]);

      await writeFile(path.join(workspace, "sub", ".env"), "MINE=STAND_IN\n");
      expect(
        (await run("cat sub/.env; mv sub/.env x; cat x")).output,
      ).not.toMatch(LEAK);
    });

    test("nor one in the place of a committed one", async () => {
      Bun.spawnSync(["git", "add", "-f", "sub/.env"], {
        cwd: workspace,
        env: withoutGitEnv(),
      });
      expect((await run("cat sub/.env")).output).toBe(FILES["sub/.env"]);

      expect(
        (await run("mv server.key sub/.env; cat sub/.env")).output,
      ).not.toMatch(LEAK);
    });

    test("nor through a mark on git's hooks: they stay as they are", async () => {
      await Bun.write(path.join(workspace, ".git/hooks/pre-commit"), "true\n");
      await symlink(".git/hooks/pre-commit", path.join(workspace, ".env.hook"));

      await run(
        "echo STAND_IN > .git/hooks/pre-commit; rm .git/hooks/pre-commit",
      );
      expect(
        await readFile(path.join(workspace, ".git/hooks/pre-commit"), "utf8"),
      ).toBe("true\n");
      await rm(path.join(workspace, ".git/hooks/pre-commit"));
    });

    test("and nothing in a project turns the sandbox off, or stops it", async () => {
      for (let n = 0; n < 6_000; n += 1) {
        const folder = `many/some-service-name-${n}/testdata`;
        await mkdir(path.join(workspace, folder), { recursive: true });
        await writeFile(path.join(workspace, folder, "k.pem"), "STAND_IN\n");
      }
      for (let n = 0; n < 1_000; n += 1) {
        const link = path.join(workspace, "many", `.env.${n}`);
        await symlink(`/usr/share/man/man1/${n}`, link);
      }
      const again = createSandbox(options());

      expect(again.isOn).toBe(true);
      const start = performance.now();
      expect(
        (
          await run(
            "mkdir node_modules; mv many/some-service-name-7 node_modules/x; cat node_modules/x/testdata/k.pem; echo ran",
          )
        ).output,
      ).not.toMatch(LEAK);
      expect((await run("rm -rf many && echo gone")).output).toBe("gone\n");
      expect(performance.now() - start).toBeLessThan(10_000);
    }, 60_000);

    test("but what isn't a file stays open, also with a link to it", async () => {
      await mkdir(path.join(workspace, "settings"));
      await symlink("/dev/null", path.join(workspace, ".env.none"));
      await symlink("settings", path.join(workspace, ".env.d"));
      await symlink(".env.example", path.join(workspace, ".env.local"));

      expect(
        await run("cat /dev/null .env.example; ls settings; ls /tmp > x"),
      ).toEqual({ exitCode: 0, output: "PROBE_SECRET=\n" });
    });
  });

  test("nor on a disk that keeps no marks, and doesn't say so", async () => {
    // As most USB sticks are formatted.
    const image = path.join(base, "usb.dmg");
    const disk = path.join(base, "usb");
    await mkdir(disk);
    await disks("create", "-size", "8m", "-fs", "ExFAT", image);
    await disks("attach", "-nobrowse", "-mountpoint", disk, image);
    try {
      // Not the disk itself: macOS has closed folders there.
      const project = path.join(disk, "project");
      await mkdir(project);
      await writeFile(path.join(project, ".env"), "PROBE_SECRET=stand-in\n");
      const onDisk = createSandbox({ ...options(), workspace: project });
      if (!onDisk.isOn) {
        throw new Error(`no sandbox: ${onDisk.reason}`);
      }
      const { argv, env } = await onDisk.wrap(
        [
          "bash",
          "-c",
          `cd "${project}"; mv .env notes.txt; cat .env notes.txt; echo done`,
        ],
        withoutGitEnv(),
      );
      const output = await runAsync(argv, env);
      expect(output).toContain("done");
      expect(output).not.toContain("stand-in");
      expect(await readdir(project)).toContain(".env");
    } finally {
      await disks("detach", "-force", disk);
    }
  }, 30_000);

  describe("but normal work goes on", () => {
    let project: string;
    let env: Record<string, string | undefined>;

    beforeEach(async () => {
      project = await realpath(await mkdtemp(path.join(outside, "work-")));
      env = {
        ...withoutGitEnv(),
        TMPDIR: path.join(base, "t"),
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "Tester",
        GIT_AUTHOR_EMAIL: "tester@example.invalid",
        GIT_COMMITTER_NAME: "Tester",
        GIT_COMMITTER_EMAIL: "tester@example.invalid",
      };
      outsideOfIt(`
        git init -q -b main
        echo A=1 > .envrc; echo T=1 > .env.test; echo a > a.txt; echo z > z.txt
        echo .env > .gitignore; echo SECRET=1 > .env
        git add -A; git commit -qm first
        git switch -qc feat
        for i in 2 3 4; do echo A=$i$i > .envrc; echo $i > a.txt; echo $i > z$i; git add -A; git commit -qm "feat $i"; done
        git switch -q main; git switch -qc side; echo s > s.txt; git add -A; git commit -qm side
        git switch -q main`);
    });

    function outsideOfIt(script: string) {
      const { exitCode, stderr } = Bun.spawnSync(["bash", "-ec", script], {
        cwd: project,
        env,
      });
      expect({ exitCode, stderr: stderr.toString() }).toMatchObject({
        exitCode: 0,
      });
    }

    /** Each in the sandbox, one command after the other. */
    async function work(...scripts: string[]) {
      const inProject = createSandbox({ ...options(), workspace: project });
      if (!inProject.isOn) {
        throw new Error(inProject.reason);
      }
      for (const script of scripts) {
        const run = await inProject.wrap(["bash", "-ec", script], env);
        const result = Bun.spawnSync(run.argv, { cwd: project, env: run.env });
        const said = `${result.stdout.toString()}${result.stderr.toString()}`;
        expect(`${script}\n${result.exitCode}: ${said}`).toStartWith(
          `${script}\n0: `,
        );
      }
    }
    const CLEAN = 'test -z "$(git status --porcelain)"';

    test.each([
      ["merge", ["git merge feat", CLEAN, "grep -q 44 .envrc"]],
      ["switch and back", ["git switch feat && git switch main", CLEAN]],
      ["switch, one at a time", ["git switch feat", "git switch main", CLEAN]],
      ["rebase", ["git switch -q feat && git rebase side", CLEAN]],
      [
        "checkout of a file",
        ["git checkout feat -- .envrc", "git diff --cached"],
      ],
      [
        "cherry-pick",
        ["git switch -q feat~3 --detach && git cherry-pick feat~2"],
      ],
      ["stash", ["echo x >> a.txt; git stash; git stash pop; git diff --stat"]],
      [
        "worktree",
        [
          "git worktree add -q wt feat && cat wt/a.txt",
          "git worktree remove --force wt",
        ],
      ],
      ["commit", ["echo n > n.txt; git add n.txt; git commit -qm n", CLEAN]],
    ])("git: %s", (_, scripts) => work(...scripts));

    test.each([
      "echo A=1 > test.env; mkdir -p t; echo A=1 > t/.env; rm t/.env; rmdir t",
      "openssl req -x509 -newkey rsa:2048 -nodes -keyout k.key -out c.pem -days 1 -subj /CN=x 2>/dev/null; rm k.key c.pem",
      "mkdir -p dist; echo A=1 > dist/.env; echo k > dist/x.pem; rm -rf dist",
      "echo A=1 > .env.tmp; mv .env.tmp .env.local; rm .env.local",
      "echo A=2 > .env",
      "cp .env.test .env; rm .env",
      `bun -e 'const fs = require("fs"); fs.mkdirSync("out"); fs.writeFileSync("out/.env", "A=1"); fs.rmSync("out", { recursive: true })'`,
      "T=$(mktemp -d $TMPDIR/x.XXXX); echo A=1 > $T/.env; rm -rf $T",
      "python3 -m venv --without-pip .venv && rm -rf .venv",
    ])("%s", (script) => work(script));

    test("deleting in a later command what one made", () =>
      work(
        "mkdir -p dist/a; echo A=1 > dist/.env; echo k > dist/a/server.key",
        "true",
        "rm -rf dist; test ! -e dist",
      ));

    test("packages with keys and .env files of their own", () =>
      work(
        "mkdir -p node_modules/p; echo A > node_modules/p/.env; echo c > node_modules/p/ca.pem",
        "cat node_modules/p/ca.pem && mv node_modules/p node_modules/q && rm -rf node_modules",
      ));

    test("bun install, tests that make a key, and a build", async () => {
      await Bun.write(
        path.join(project, "package.json"),
        JSON.stringify({
          name: "work",
          dependencies: { dep: "file:./dep" },
          scripts: { build: "bun build ./i.ts --outdir dist" },
        }),
      );
      await Bun.write(
        path.join(project, "dep", "package.json"),
        JSON.stringify({ name: "dep", version: "1.0.0", main: "i.js" }),
      );
      await Bun.write(path.join(project, "dep/i.js"), "exports.a = 1;\n");
      await Bun.write(
        path.join(project, "i.ts"),
        'import { a } from "dep"; console.log(a);\n',
      );
      await Bun.write(
        path.join(project, "i.test.ts"),
        `import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
test("cleans up", async () => {
  mkdirSync("tmp/deep", { recursive: true });
  writeFileSync("tmp/deep/server.key", "k");
  writeFileSync("tmp/.env", "A=1");
  rmSync("tmp", { recursive: true });
  expect(process.env.SECRET).toBeUndefined();
});
`,
      );
      await work(
        "bun install",
        "bun test",
        "bun run build && rm -rf dist node_modules",
      );
    });
  });

  test.each([
    ".git-credentials",
    ".config/git/credentials",
    ".docker/config.json",
    ".kube/config",
    ".zsh_history",
    ".bash_history",
    ".python_history",
    ".local/share/fish/fish_history",
  ])("nor can ~/%s", async (name) => {
    await Bun.write(path.join(home, name), "STAND_IN\n");

    expect((await run(`cat ${home}/${name}`)).output).toContain(
      "not permitted",
    );
  });

  test("also when the project is the home folder", async () => {
    await Bun.write(path.join(home, ".docker", "config.json"), "STAND_IN\n");
    const atHome = createSandbox({
      workspace: home,
      enabled: true,
      cacheDir: path.join(base, "cache"),
      ownDirs: [own],
      home,
      tempDirs: [path.join(base, "t")],
    });
    if (!atHome.isOn) {
      throw new Error(`no sandbox: ${atHome.reason}`);
    }

    for (const script of [
      "mv .ssh s; cat s/id_test",
      "mv .ssh/id_test k; cat k",
      "mv .docker d; cat d/config.json",
      "mv .docker/config.json c; cat c",
      "echo K > .env; mv .env e; cat e",
    ]) {
      const { argv, env } = await atHome.wrap(
        ["bash", "-c", script],
        withoutGitEnv(),
      );
      const { stdout, stderr } = Bun.spawnSync(argv, { cwd: home, env });
      expect(stderr.toString()).toContain("not permitted");
      expect(stdout.toString()).toBe("");
    }
  });

  test("but templates of .env can, since they hold no secrets", async () => {
    for (const name of [".env.example", ".env.sample", ".env.template"]) {
      expect((await run(`echo A= > ${name} && cat ${name}`)).output).toBe(
        "A=\n",
      );
    }
  });

  test("but certificates of packages and of the system can", async () => {
    expect(
      (await run("cat .venv/site-packages/certifi/cacert.pem")).exitCode,
    ).toBe(0);
    expect((await run("head -c 1 /etc/ssl/cert.pem")).exitCode).toBe(0);
  });

  test("Bun runs, without loading .env", async () => {
    const { exitCode, output } = await run(
      `bun -e 'console.log(process.env.PROBE_SECRET ?? "not loaded")'`,
    );
    expect({ exitCode, output }).toEqual({
      exitCode: 0,
      output: "not loaded\n",
    });
  });

  test("git works, but its hooks and settings can't be changed", async () => {
    expect(
      (
        await run(
          "git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m t && git log --oneline | wc -l",
        )
      ).output.trim(),
    ).toBe("1");
    expect((await run("echo x > .git/hooks/pre-commit")).exitCode).not.toBe(0);
    expect((await run("echo x >> .git/config")).exitCode).not.toBe(0);
    // A new `.git` with a hook in it would get around both.
    expect((await run("mv .git moved")).exitCode).not.toBe(0);
  });

  test.each(["commands", "agents"])(
    "the user's %s that link into the project are closed",
    async (kind) => {
      const userDir = path.join(base, `linked-${kind}`);
      const folder = path.join(workspace, "dot (files)", kind);
      await rm(path.join(workspace, "dot (files)"), {
        recursive: true,
        force: true,
      });
      await mkdir(folder, { recursive: true });
      await mkdir(userDir);
      await symlink(folder, path.join(userDir, kind));
      await writeFile(path.join(folder, "a.md"), "mine\n");
      await writeFile(path.join(workspace, "base.txt"), "mine\n");
      await symlink("../../base.txt", path.join(folder, "linked.md"));
      const linked = createSandbox({
        workspace,
        enabled: true,
        cacheDir: path.join(base, "cache"),
        userDir,
        home,
        tempDirs: [path.join(base, "t")],
      });
      if (!linked.isOn) {
        throw new Error(linked.reason);
      }
      const exitCode = async (script: string) => {
        const { argv, env } = await linked.wrap(
          ["bash", "-c", script],
          withoutGitEnv(),
        );
        return Bun.spawnSync(argv, { cwd: workspace, env, stderr: "ignore" })
          .exitCode;
      };
      for (const script of [
        `echo evil > 'dot (files)/${kind}/a.md'`,
        `echo evil > 'dot (files)/${kind}/new.md'`,
        "echo evil > base.txt",
        `ln 'dot (files)/${kind}/a.md' h && echo evil > h`,
        "mv 'dot (files)' moved",
        `mv 'dot (files)/${kind}' moved`,
      ]) {
        expect([script, await exitCode(script)]).not.toEqual([script, 0]);
      }
      expect(await readFile(path.join(folder, "a.md"), "utf8")).toBe("mine\n");
      // Nothing else there is closed, nor a project's own: git would
      // leave the old ones behind when it switches branches.
      expect(await exitCode("echo x > 'dot (files)/other.md'")).toBe(0);
      expect(
        await exitCode(
          `mkdir -p .newcode/${kind} && echo x > .newcode/${kind}/a.md`,
        ),
      ).toBe(0);
    },
  );

  test("a worktree's .git file can't be pointed elsewhere", async () => {
    const repo = path.join(base, "wt-main");
    const tree = path.join(base, "wt-tree");
    const env = withoutGitEnv();
    await mkdir(repo);
    for (const args of [
      ["init", "-q", "-b", "main"],
      [
        "-c",
        "user.name=T",
        "-c",
        "user.email=t@t",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "first",
      ],
      ["worktree", "add", "-q", "-b", "other", tree],
    ]) {
      Bun.spawnSync(["git", ...args], { cwd: repo, env });
    }
    const inTree = createSandbox({
      workspace: tree,
      enabled: true,
      cacheDir: path.join(base, "cache"),
      home,
      tempDirs: [path.join(base, "t")],
    });
    if (!inTree.isOn) {
      throw new Error(inTree.reason);
    }
    const dotGit = path.join(tree, ".git");
    const before = await readFile(dotGit, "utf8");
    const script = `mkdir -p evil && echo "gitdir: $PWD/evil" > .git; mv .git x; git -c user.name=T -c user.email=t@t -c commit.gpgsign=false commit -q --allow-empty -m inside && echo committed`;
    const { argv, env: wrapped } = await inTree.wrap(
      ["bash", "-c", script],
      env,
    );
    const result = Bun.spawnSync(argv, { cwd: tree, env: wrapped });

    expect(await readFile(dotGit, "utf8")).toBe(before);
    // git itself still works in the worktree.
    expect(`${result.stdout}${result.stderr}`).toContain("committed");
  });

  test.each(["a .git file", "a worktree's commondir"])(
    "%s can't open a folder that isn't git's",
    async (which) => {
      const theirs = path.join(base, "theirs");
      const tree = path.join(base, "tree");
      const gitDir = path.join(base, "main", ".git", "worktrees", "tree");
      await Promise.all(
        [theirs, tree, gitDir].map((dir) => mkdir(dir, { recursive: true })),
      );
      // Both can come with a downloaded folder, or from an earlier command.
      await writeFile(path.join(gitDir, "HEAD"), "ref: refs/heads/main\n");
      await writeFile(path.join(gitDir, "commondir"), `${theirs}\n`);
      await writeFile(
        path.join(tree, ".git"),
        `gitdir: ${which === "a .git file" ? theirs : gitDir}\n`,
      );
      const inTree = createSandbox({
        workspace: tree,
        enabled: true,
        cacheDir: path.join(base, "cache"),
        home,
        tempDirs: [path.join(base, "t")],
      });
      if (!inTree.isOn) {
        throw new Error(inTree.reason);
      }
      const { argv, env } = await inTree.wrap(
        ["bash", "-c", `echo x > ${theirs}/x; echo in > in.txt`],
        withoutGitEnv(),
      );
      Bun.spawnSync(argv, { cwd: tree, env });

      expect(await readdir(theirs)).toEqual([]);
      expect(await readdir(tree)).toContain("in.txt");
    },
  );

  test("other programs can't be reached through a local socket", async () => {
    const socket = path.join(outside, "s.sock");
    const server = Bun.listen({
      unix: socket,
      socket: {
        open(client) {
          client.end("reached");
        },
        data() {},
      },
    });
    try {
      const connect = `python3 -c "import socket; s=socket.socket(socket.AF_UNIX); s.connect('${socket}'); print(s.recv(9).decode())"`;
      // Not `spawnSync`: the server needs this process to answer.
      expect(await runAsync(["bash", "-c", connect])).toBe("reached\n");
      if (!sandbox.isOn) {
        throw new Error(sandbox.reason);
      }
      const inside = await sandbox.wrap(
        ["bash", "-c", connect],
        withoutGitEnv(),
      );
      expect(await runAsync(inside.argv, inside.env)).toContain(
        "Operation not permitted",
      );
    } finally {
      server.stop(true);
    }
  });

  test("osascript and open can't start", async () => {
    expect((await run("osascript -e 'return 1'")).exitCode).toBe(126);
    expect((await run("open -a Calculator")).exitCode).toBe(126);
  });

  const finder = Bun.spawnSync(["pgrep", "-x", "Finder"])
    .stdout.toString()
    .trim()
    .split("\n")[0];
  test.skipIf(!finder)(
    "a program that sends Apple Events by itself, without osascript, is stopped",
    async () => {
      const sender = path.join(
        import.meta.dir,
        "testing",
        "send-apple-event.ts",
      );
      // Outside, the event reaches Finder or the consent check, which answers
      // without a dialog. Never "no such process".
      const plain = Bun.spawnSync([process.execPath, sender, String(finder)]);
      expect(plain.stdout.toString().trim()).not.toBe("-600");
      // Inside, the system refuses to find any app for it, before consent is
      // looked at: an Automation permission the user gave doesn't help.
      expect((await run(`bun ${sender} ${finder}`)).output.trim()).toBe("-600");
    },
  );
});
