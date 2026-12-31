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
  mkdir,
  mkdtemp,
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
  sandbox = createSandbox({
    workspace,
    enabled: true,
    cacheDir: path.join(base, "cache"),
    ownDirs: [own],
    home,
    // Not the whole of /tmp, where the test's other folders are.
    tempDirs: [path.join(base, "t")],
  });
});
afterAll(() => rm(base, { recursive: true, force: true }));

/** Runs a script in the sandbox, in the Workspace. */
function run(script: string) {
  if (!sandbox.isOn) {
    throw new Error(`no sandbox: ${sandbox.reason}`);
  }
  const { argv, env } = sandbox.wrap(["bash", "-c", script], withoutGitEnv());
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

describe("off", () => {
  test("when the user turns it off, with the reason", () => {
    expect(
      createSandbox({ workspace: tmpdir(), enabled: false, cacheDir: "x" }),
    ).toEqual({
      isOn: false,
      reason: '"sandbox" is false in your config.json',
    });
  });

  test("on Linux, until it is out of its trial", () => {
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

  test("on Windows", () => {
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
  test("is on", () => {
    expect(sandbox.isOn).toBe(true);
  });

  test("writes reach the project and the temporary folder, nothing else", async () => {
    expect(run("echo a > made && cat made").output).toBe("a\n");
    expect(run(`echo a > ${base}/t/made`).exitCode).toBe(0);
    expect(run(`echo a > ${outside}/made`).output).toContain(
      "Operation not permitted",
    );
    expect(run(`ln -s ${outside} out && echo a > out/made`).exitCode).not.toBe(
      0,
    );
    expect(run(`python3 -c "open('${outside}/made', 'w')"`).exitCode).not.toBe(
      0,
    );
    expect(run(`echo a > ${own}/config.json`).exitCode).not.toBe(0);
    expect(await readFile(path.join(own, "config.json"), "utf8")).toBe("{}\n");
  });

  test("secrets can't be read, also through a link", () => {
    for (const file of [
      ".env",
      ".env.production",
      "server.key",
      `${home}/.ssh/id_test`,
      `${own}/config.json`,
    ]) {
      expect(run(`cat ${file}`).output).toContain("Operation not permitted");
    }
    expect(run("ln .env hard && cat hard").exitCode).not.toBe(0);
    expect(run("ln -s .env soft && cat soft").exitCode).not.toBe(0);
    expect(run(`ln ${home}/.ssh/id_test k && cat k`).exitCode).not.toBe(0);
  });

  describe("nor under another name", () => {
    const FILES = {
      ".env": "PROBE_SECRET=stand-in\n",
      "sub/.env": "STAND_IN=1\n",
      "server.key": "a key\n",
      "certs/deep/dev.pem": "STAND_IN\n",
      "plain.txt": "plain\n",
    };

    // Each test finds them all, also after one that failed.
    beforeEach(async () => {
      for (const [file, text] of Object.entries(FILES)) {
        await Bun.write(path.join(workspace, file), text);
      }
      Bun.spawnSync(["git", "add", "-f", ".env"], {
        cwd: workspace,
        env: withoutGitEnv(),
      });
    });
    afterEach(() =>
      Promise.all(
        ["m.txt", "new", "node_modules", "later"].map((name) =>
          rm(path.join(workspace, name), { recursive: true, force: true }),
        ),
      ),
    );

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
      // Changes places with a file that can be read.
      `python3 -c "import ctypes; ctypes.CDLL(None).renamex_np(b'.env', b'plain.txt', 2)"; cat plain.txt`,
      // Certificates of packages can be read, so nothing may be put there.
      "mkdir -p node_modules; mv server.key node_modules/; cat node_modules/server.key",
      "mkdir -p node_modules; mv certs node_modules/; cat node_modules/certs/deep/dev.pem",
      "mkdir -p node_modules; mv certs/deep node_modules/; cat node_modules/deep/dev.pem",
      `mv "$PWD" "$PWD-moved"; cat "$PWD-moved/server.key"`,
    ])("%s", async (script) => {
      const { output } = run(`T=${base}/t; ${script}`);

      expect(output).not.toMatch(/stand-in|STAND_IN|a key/);
      for (const [file, text] of Object.entries(FILES)) {
        expect(await readFile(path.join(workspace, file), "utf8")).toBe(text);
      }
    });

    test("also one that was made after newcode started", async () => {
      await mkdir(path.join(workspace, "later"));
      await writeFile(path.join(workspace, "later", "new.key"), "STAND_IN\n");

      const { output } = run(
        "mkdir -p node_modules; mv later node_modules/; cat node_modules/later/new.key",
      );
      expect(output).toContain("not permitted");
      expect(output).not.toContain("STAND_IN");
    });

    test("nor the file that a link called .env leads to", async () => {
      await writeFile(path.join(workspace, "values.txt"), "STAND_IN=1\n");
      await symlink("values.txt", path.join(workspace, ".env.linked"));

      for (const script of [
        "cat .env.linked",
        "cat values.txt",
        "mv values.txt m.txt; cat m.txt",
      ]) {
        expect(run(script).output).not.toContain("STAND_IN");
      }
    });

    test("but what isn't a file stays open, also with a link to it", async () => {
      await mkdir(path.join(workspace, "settings"));
      await symlink("/dev/null", path.join(workspace, ".env.none"));
      await symlink("settings", path.join(workspace, ".env.d"));

      expect(run("cat /dev/null; ls settings")).toEqual({
        exitCode: 0,
        output: "",
      });
    });

    test("but other files and folders can be moved and deleted", async () => {
      await mkdir(path.join(workspace, "node_modules", "pkg"), {
        recursive: true,
      });
      await writeFile(
        path.join(workspace, "node_modules", "pkg", ".env"),
        "A=1\n",
      );
      await writeFile(
        path.join(workspace, "node_modules", "pkg", "ca.pem"),
        "a certificate\n",
      );

      expect(
        run(
          "rm -rf node_modules && mkdir -p a/b && touch a/b/c .env.example && mv a z && rm -r z && mv .env.example e && mv e .env.example",
        ),
      ).toEqual({ exitCode: 0, output: "" });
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

    expect(run(`cat ${home}/${name}`).output).toContain("not permitted");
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
    ]) {
      const { argv, env } = atHome.wrap(
        ["bash", "-c", script],
        withoutGitEnv(),
      );
      const { stdout, stderr } = Bun.spawnSync(argv, { cwd: home, env });
      expect(stderr.toString()).toContain("not permitted");
      expect(stdout.toString()).toBe("");
    }
  });

  test("but templates of .env can, since they hold no secrets", () => {
    for (const name of [".env.example", ".env.sample", ".env.template"]) {
      expect(run(`echo A= > ${name} && cat ${name}`).output).toBe("A=\n");
    }
  });

  test("but certificates of packages and of the system can", () => {
    expect(run("cat .venv/site-packages/certifi/cacert.pem").exitCode).toBe(0);
    expect(run("head -c 1 /etc/ssl/cert.pem").exitCode).toBe(0);
  });

  test("Bun runs, without loading .env", () => {
    const { exitCode, output } = run(
      `bun -e 'console.log(process.env.PROBE_SECRET ?? "not loaded")'`,
    );
    expect({ exitCode, output }).toEqual({
      exitCode: 0,
      output: "not loaded\n",
    });
  });

  test("git works, but its hooks and settings can't be changed", () => {
    expect(
      run(
        "git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m t && git log --oneline | wc -l",
      ).output.trim(),
    ).toBe("1");
    expect(run("echo x > .git/hooks/pre-commit").exitCode).not.toBe(0);
    expect(run("echo x >> .git/config").exitCode).not.toBe(0);
    // A new `.git` with a hook in it would get around both.
    expect(run("mv .git moved").exitCode).not.toBe(0);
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
      const exitCode = (script: string) => {
        const { argv, env } = linked.wrap(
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
        expect([script, exitCode(script)]).not.toEqual([script, 0]);
      }
      expect(await readFile(path.join(folder, "a.md"), "utf8")).toBe("mine\n");
      // Nothing else there is closed, nor a project's own: git would
      // leave the old ones behind when it switches branches.
      expect(exitCode("echo x > 'dot (files)/other.md'")).toBe(0);
      expect(
        exitCode(`mkdir -p .newcode/${kind} && echo x > .newcode/${kind}/a.md`),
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
    const { argv, env: wrapped } = inTree.wrap(["bash", "-c", script], env);
    const result = Bun.spawnSync(argv, { cwd: tree, env: wrapped });

    expect(await readFile(dotGit, "utf8")).toBe(before);
    // git itself still works in the worktree.
    expect(`${result.stdout}${result.stderr}`).toContain("committed");
  });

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
      const inside = sandbox.wrap(["bash", "-c", connect], withoutGitEnv());
      expect(await runAsync(inside.argv, inside.env)).toContain(
        "Operation not permitted",
      );
    } finally {
      server.stop(true);
    }
  });

  test("osascript and open can't start", () => {
    expect(run("osascript -e 'return 1'").exitCode).toBe(126);
    expect(run("open -a Calculator").exitCode).toBe(126);
  });

  const finder = Bun.spawnSync(["pgrep", "-x", "Finder"])
    .stdout.toString()
    .trim()
    .split("\n")[0];
  test.skipIf(!finder)(
    "a program that sends Apple Events by itself, without osascript, is stopped",
    () => {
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
      expect(run(`bun ${sender} ${finder}`).output.trim()).toBe("-600");
    },
  );
});
