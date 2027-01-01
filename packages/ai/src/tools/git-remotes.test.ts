import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createFileReads, createGuardedRunTool } from "../client";
import { createPermissions } from "../permissions/permissions";
import { forgetWritableFolders } from "../processes/outside-program";
import { createSandbox } from "../sandbox/sandbox";

// What the other git tests forbid must leave everyday work as it was: hooks
// that use the project's own programs, and remotes over https and ssh.

const isMac = process.platform === "darwin";
const PASSWORD = "stand-in-password";

let base: string;
let home: string;
let root: string;
let bare: string;
let venv: string;
let safe: string;
let server: ReturnType<typeof Bun.serve> | null = null;
const saved = {
  HOME: process.env.HOME,
  PATH: process.env.PATH,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
};

beforeEach(async () => {
  forgetWritableFolders();
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-remote-")));
  home = path.join(base, "home");
  root = path.join(base, "project");
  bare = path.join(base, "remotes", "project.git");
  venv = path.join(root, ".venv", "bin");
  safe = path.join(base, "safe");
  for (const folder of [home, venv, safe, path.join(base, "t")]) {
    await mkdir(folder, { recursive: true });
  }
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  git(root, "init", "-q", "--bare", bare);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "--global", "user.name", "Test");
  git(root, "config", "--global", "user.email", "test@example.invalid");
  await writeFile(
    path.join(root, ".gitignore"),
    ".venv\nnode_modules\n*.log\n",
  );
  await writeFile(path.join(root, "a.txt"), "one\n");
  process.env.PATH = `${venv}:${safe}:${saved.PATH}`;
  // Hooks that need programs of the project's: by name, and by their folder.
  await executable(
    path.join(venv, "check-it"),
    'echo "checked $1" >> hook.log',
  );
  await executable(
    path.join(root, "node_modules", ".bin", "lint-it"),
    'echo "linted $1" >> hook.log',
  );
  for (const hook of ["pre-commit", "pre-push"]) {
    await executable(
      path.join(root, ".git", "hooks", hook),
      `check-it ${hook} && PATH="node_modules/.bin:$PATH" lint-it ${hook}`,
    );
  }
});
afterEach(async () => {
  await server?.stop(true);
  server = null;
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
    env: { ...withoutGitEnv(), HOME: home, PATH: saved.PATH },
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

async function executable(file: string, script: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `#!/bin/sh\n${script}\n`);
  await chmod(file, 0o755);
}

/** An agent whose user is asked about nothing but what git would start. */
function agent(workspace = root) {
  const sandbox = createSandbox({
    workspace,
    enabled: true,
    cacheDir: path.join(base, "cache"),
    home,
    tempDirs: [path.join(base, "t")],
  });
  const asked: string[] = [];
  const run = createGuardedRunTool({
    workspaceRoot: workspace,
    mode: "build",
    sandbox,
    reads: createFileReads(),
    repeatedCalls: null,
    permissions: createPermissions({
      workspaceRoot: workspace,
      rules: () => [{ tool: "bash", match: "git push *", effect: "allow" }],
      ask: async ({ subject }) => {
        asked.push(subject);
        return { allow: "no", feedback: null };
      },
      sandboxed: sandbox.isOn,
    }),
    checkpoints: { record: (_tool, _input, runTool) => runTool() },
  });
  return { asked, run };
}

/** Git's own server for https, which wants a password. */
async function serve(): Promise<string> {
  const key = path.join(base, "key.pem");
  const cert = path.join(base, "cert.pem");
  const made = Bun.spawnSync(
    `openssl req -x509 -newkey rsa:2048 -nodes -keyout ${key} -out ${cert} -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost`.split(
      " ",
    ),
    { stderr: "ignore" },
  );
  expect(made.exitCode).toBe(0);
  git(bare, "config", "http.receivepack", "true");
  git(root, "config", "--global", "http.sslCAInfo", cert);
  const backend = path.join(git(root, "--exec-path"), "git-http-backend");
  const wanted = `Basic ${btoa(`me:${PASSWORD}`)}`;
  server = Bun.serve({
    port: 0,
    hostname: "localhost",
    tls: { key: Bun.file(key), cert: Bun.file(cert) },
    async fetch(request) {
      if (request.headers.get("authorization") !== wanted) {
        return new Response("no", {
          status: 401,
          headers: { "WWW-Authenticate": 'Basic realm="test"' },
        });
      }
      const url = new URL(request.url);
      const body = await request.arrayBuffer();
      const cgi = Bun.spawn([backend], {
        env: {
          PATH: saved.PATH,
          GIT_PROJECT_ROOT: path.dirname(bare),
          GIT_HTTP_EXPORT_ALL: "1",
          REMOTE_USER: "me",
          REQUEST_METHOD: request.method,
          PATH_INFO: url.pathname,
          QUERY_STRING: url.search.slice(1),
          CONTENT_TYPE: request.headers.get("content-type") ?? "",
          CONTENT_LENGTH: String(body.byteLength),
          HTTP_CONTENT_ENCODING: request.headers.get("content-encoding") ?? "",
          HTTP_GIT_PROTOCOL: request.headers.get("git-protocol") ?? "",
        },
        stdin: new Blob([body]),
        stdout: "pipe",
        stderr: "ignore",
      });
      const reply = Buffer.from(await new Response(cgi.stdout).arrayBuffer());
      const end = reply.indexOf("\r\n\r\n");
      const headers = new Headers();
      let status = 200;
      for (const line of reply.subarray(0, end).toString().split("\r\n")) {
        const [name = "", value = ""] = line.split(": ");
        if (name === "Status") {
          status = Number.parseInt(value, 10);
        } else {
          headers.set(name, value);
        }
      }
      return new Response(reply.subarray(end + 4), { status, headers });
    },
  });
  return `https://localhost:${server.port}/project.git`;
}

const pushedSubjects = () => git(bare, "log", "main", "--format=%s");
const log = (folder = root) => readFile(path.join(folder, "hook.log"), "utf8");

async function commitAndPush(run: ReturnType<typeof agent>["run"]) {
  expect(
    await run("git_commit", {
      message: "first",
      files: [".gitignore", "a.txt"],
    }),
  ).toMatchObject({ done: true });
  expect(
    await run("git_push", { remote: "origin", branch: "main" }),
  ).toMatchObject({ done: true });
  expect(pushedSubjects()).toBe("first");
  expect(await log()).toBe(
    "checked pre-commit\nlinted pre-commit\nchecked pre-push\nlinted pre-push\n",
  );
}

test.if(isMac)("over https, with the user's credential helper", async () => {
  git(root, "remote", "add", "origin", await serve());
  const helped = path.join(base, "helped.txt");
  // By its name, as `gh` and `osxkeychain` are found.
  await executable(
    path.join(safe, "git-credential-standin"),
    `echo "$1" >> "${helped}"; echo username=me; echo password=${PASSWORD}`,
  );
  // First an empty one, which takes out those before it: the computer's own
  // settings can name the real keychain.
  git(root, "config", "--global", "--add", "credential.helper", "");
  git(root, "config", "--global", "--add", "credential.helper", "standin");
  const { asked, run } = agent();
  await commitAndPush(run);
  expect(asked).toEqual([]);
  expect((await readFile(helped, "utf8")).split("\n")).toEqual([
    "get",
    "store",
    "",
  ]);
});

test.if(isMac)("over ssh, with the user's ssh", async () => {
  git(root, "remote", "add", "origin", `git@host.invalid:${bare}`);
  // Runs here what it is asked to run on the other computer.
  await executable(
    path.join(safe, "ssh"),
    'for last; do :; done\nexec sh -c "$last"',
  );
  const { asked, run } = agent();
  await commitAndPush(run);
  expect(asked).toEqual([]);
});

test.if(isMac)("from a worktree", async () => {
  git(root, "remote", "add", "origin", bare);
  git(root, "add", "-A");
  git(root, "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "first");
  const tree = path.join(base, "tree");
  git(root, "worktree", "add", "-q", "-b", "side", tree);
  await writeFile(path.join(tree, "b.txt"), "two\n");
  await mkdir(path.join(tree, "node_modules", ".bin"), { recursive: true });
  await executable(
    path.join(tree, "node_modules", ".bin", "lint-it"),
    'echo "linted $1" >> hook.log',
  );
  const { asked, run } = agent(tree);

  expect(
    await run("bash", { command: "git status --short && git add b.txt" }),
  ).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("b.txt") });
  expect(await run("git_commit", { message: "in the tree" })).toMatchObject({
    done: true,
  });
  expect(
    await run("git_push", { remote: "origin", branch: "side" }),
  ).toMatchObject({ done: true });
  expect(git(bare, "log", "side", "--format=%s")).toBe("in the tree\nfirst");
  expect(await log(tree)).toContain("linted pre-push");
  expect(asked).toEqual([]);
});

test.if(isMac)("commands use the project's own programs", async () => {
  const { run } = agent();
  expect(
    await run("bash", {
      command:
        "check-it now && PATH=node_modules/.bin:$PATH lint-it now && cat hook.log && command -v check-it",
    }),
  ).toMatchObject({
    exitCode: 0,
    stdout: `checked now\nlinted now\n${path.join(venv, "check-it")}\n`,
  });
});
