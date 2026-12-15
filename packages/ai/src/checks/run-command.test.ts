import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSandbox, type Sandbox } from "../sandbox/sandbox";
import { runCommand } from "./run-command";

let base: string;
let workspace: string;
let sandbox: Sandbox;

beforeAll(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-run-")));
  workspace = path.join(base, "ws");
  await mkdir(path.join(workspace, "tmp"), { recursive: true });
  sandbox = createSandbox({
    workspace,
    enabled: true,
    cacheDir: path.join(base, "cache"),
    tempDirs: [path.join(workspace, "tmp")],
  });
});
afterAll(() => rm(base, { recursive: true, force: true }));

const run = (argv: string[]) =>
  runCommand({
    argv,
    cwd: workspace,
    timeoutMs: 10_000,
    signal: new AbortController().signal,
    sandbox,
  });

test.skipIf(process.platform !== "darwin")(
  "a check runs in the sandbox: the project's code can't write outside it",
  async () => {
    expect(sandbox.isOn).toBe(true);
    expect(await run(["bash", "-c", "echo a > made && cat made"])).toEqual({
      ended: "exited",
      exitCode: 0,
      output: "a\n",
      missing: null,
    });
    const outside = await run(["bash", "-c", `echo a > ${base}/made`]);
    expect(outside).toMatchObject({ ended: "exited", exitCode: 1 });
    expect(await Bun.file(path.join(base, "made")).exists()).toBe(false);
  },
);

test("a program that isn't there is not installed, also in the sandbox", async () => {
  expect(await run(["surely-not-a-program-newcode"])).toEqual({
    ended: "not-installed",
  });
});
