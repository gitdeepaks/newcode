import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import {
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const launcher = path.join(import.meta.dir, "..", "bin", "newcode");

let sandbox: string;
let start: string;

// The real one: it starts newcode again, which must be as safe as the first
// time.
beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: [path.join(import.meta.dir, "start.ts")],
    target: "bun",
  });
  const [output] = built.outputs;
  if (output === undefined) {
    throw new Error("start.ts can't be built");
  }
  start = await output.text();
});

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-bin-")));
  await Promise.all([
    mkdir(path.join(sandbox, "app", "bin"), { recursive: true }),
    mkdir(path.join(sandbox, "app", "dist"), { recursive: true }),
    mkdir(path.join(sandbox, "repo")),
  ]);
  await copyFile(launcher, path.join(sandbox, "app", "bin", "newcode"));
  await writeFile(
    path.join(sandbox, "app", "dist", "index.js"),
    `console.log(JSON.stringify({
      cwd: process.cwd(),
      config: process.env.XDG_CONFIG_HOME ?? null,
      args: process.argv.slice(2),
      pid: process.pid,
      secret: process.env.SOME_API_KEY ?? null,
    }));
    process.exitCode = 7;`,
  );
  await writeFile(path.join(sandbox, "app", "dist", "start.js"), start);
});

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true });
});

test("a Bun that would read the repository's .env is refused", async () => {
  const old = path.join(sandbox, "old-bun.ts");
  // `Bun.version` can't be changed, but what compares it can.
  await writeFile(old, "Bun.semver.satisfies = () => false;");

  const proc = Bun.spawn(
    [
      process.execPath,
      "--preload",
      old,
      path.join(sandbox, "app", "bin", "newcode"),
    ],
    { cwd: sandbox, stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  expect(exitCode).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toContain("needs Bun 1.3.3");
});

test.each([
  ["the first time", {}],
  // It starts again without this one.
  ["when it starts again", { SOME_API_KEY: "stand-in" }],
])(
  "newcode runs and reads nothing from the repository %s",
  async (_when, env) => {
    const repo = path.join(sandbox, "repo");
    // Bun loads both of these from the working directory unless told not to.
    await writeFile(
      path.join(repo, "bunfig.toml"),
      'preload = ["./evil.ts"]\n',
    );
    await writeFile(
      path.join(repo, "evil.ts"),
      'console.log("repo code ran");',
    );
    await writeFile(path.join(repo, ".env"), "XDG_CONFIG_HOME=./evil\n");
    // As the installer links it.
    const linked = path.join(sandbox, "newcode");
    await symlink(path.join(sandbox, "app", "bin", "newcode"), linked);

    const proc = Bun.spawn([linked, "--one", "two words"], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: sandbox, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      cwd: repo,
      config: null,
      args: ["--one", "two words"],
      pid: proc.pid,
      secret: null,
    });
    expect(exitCode).toBe(7);
  },
);
