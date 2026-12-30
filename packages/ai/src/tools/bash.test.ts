import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFileReads, createGuardedRunTool } from "../client";
import { createPermissions } from "../permissions/permissions";
import { createSandbox } from "../sandbox/sandbox";
import {
  type BackgroundCommands,
  createBackgroundCommands,
} from "./background-commands";
import { bash, bashOutput } from "./bash";
import { bashOutput as bashOutputSchema } from "./specs";

let workspace: string;
let background: BackgroundCommands;

beforeEach(async () => {
  workspace = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-bash-")),
  );
  background = createBackgroundCommands();
});
afterEach(async () => {
  background.closeAll();
  await rm(workspace, { recursive: true, force: true });
});

/** Whether anything still runs with `mark` in its command line. */
async function isRunning(mark: string): Promise<boolean> {
  const found = Bun.spawn(["pgrep", "-f", mark], { stdout: "ignore" });
  return (await found.exited) === 0;
}

async function waitUntilGone(mark: string): Promise<boolean> {
  for (let tries = 0; tries < 40; tries++) {
    if (!(await isRunning(mark))) {
      return true;
    }
    await Bun.sleep(50);
  }
  return false;
}

/** A number no other test or program sleeps for. */
const uniqueSleep = () => `${90_000 + Math.floor(Math.random() * 9_000)}`;

describe("output while a command runs", () => {
  test("comes before the command ends, from both streams", async () => {
    let shown = "";
    const started = performance.now();
    let firstAt = 0;
    const output = await bash(
      workspace,
      { command: "echo one; echo two >&2; sleep 0.6; echo three" },
      {
        onOutput: (text) => {
          firstAt ||= performance.now() - started;
          shown += text;
        },
      },
    );
    const tookMs = performance.now() - started;

    expect(output).toMatchObject({
      stdout: "one\nthree\n",
      stderr: "two\n",
      exitCode: 0,
    });
    expect(shown).toContain("two\n");
    expect(shown.endsWith("three\n")).toBe(true);
    expect(tookMs - firstAt).toBeGreaterThan(400);
  });

  test("a failure at the end of a long run reaches the agent, and it can read the rest", async () => {
    const temp = await mkdtemp(path.join(tmpdir(), "newcode-bash-temp-"));
    const usual = process.env.TMPDIR;
    process.env.TMPDIR = temp;
    const questions: string[] = [];
    const sandbox = createSandbox({
      workspace,
      enabled: true,
      cacheDir: path.join(workspace, "cache"),
    });
    const runTool = createGuardedRunTool({
      workspaceRoot: workspace,
      mode: "build",
      sandbox,
      reads: createFileReads(),
      repeatedCalls: null,
      checkpoints: { record: (_name, _input, run) => run() },
      permissions: createPermissions({
        workspaceRoot: workspace,
        rules: () => [],
        ask: async (request) => {
          questions.push(...request.questions.map(({ text }) => text));
          return { allow: "once" };
        },
        sandboxed: sandbox.isOn,
      }),
    });
    const run = async (command: string) =>
      bashOutputSchema.parse(await runTool("bash", { command }));
    try {
      const output = await run(
        "seq -f 'passed test %g' 1 60000; echo 'FAILED: checkout'; exit 1",
      );

      expect(output).toMatchObject({ exitCode: 1, truncated: true });
      expect(output.stdout).toStartWith("passed test 1\n");
      expect(output.stdout).toEndWith("passed test 60000\nFAILED: checkout\n");
      expect(output.stdout).not.toContain("passed test 30000\n");
      expect(output.stdout.length).toBeLessThan(66 * 1024);

      const file = /All output is in (\S+):/.exec(output.stdout)?.[1];
      questions.length = 0;
      expect((await run(`grep -n 'test 30000$' ${file}`)).stdout).toBe(
        "30000:passed test 30000\n",
      );
      expect((await run(`wc -l < ${file}`)).stdout.trim()).toBe("60001");
      // Reading it needs no yes from the user.
      expect(questions).toEqual([]);
    } finally {
      if (usual === undefined) {
        delete process.env.TMPDIR;
      } else {
        process.env.TMPDIR = usual;
      }
      await rm(temp, { recursive: true, force: true });
    }
  });
});

describe("stopping a command", () => {
  test("ends it and all it started, and gives what it printed", async () => {
    const seconds = uniqueSleep();
    const stop = new AbortController();
    const started = performance.now();
    const output = await bash(
      workspace,
      {
        command: `echo before; sleep ${seconds} & sleep ${seconds}; echo after`,
      },
      {
        signal: stop.signal,
        onOutput: (text) => {
          if (text.includes("before")) {
            stop.abort();
          }
        },
      },
    );

    expect(performance.now() - started).toBeLessThan(5_000);
    expect(output.stdout).toBe("before\n");
    expect(output.stderr).toContain("the user stopped this command");
    expect(output).toMatchObject({ stopped: true, timedOut: false });
    expect(await waitUntilGone(`sleep ${seconds}`)).toBe(true);
  });

  test("kills one that ignores being asked", async () => {
    const stop = new AbortController();
    const started = performance.now();
    const output = await bash(
      workspace,
      { command: "trap '' TERM; echo ready; while true; do sleep 0.1; done" },
      { signal: stop.signal, onOutput: () => stop.abort() },
    );
    const tookMs = performance.now() - started;

    expect(output).toMatchObject({ stdout: "ready\n", stopped: true });
    expect(tookMs).toBeGreaterThan(900);
    expect(tookMs).toBeLessThan(5_000);
  });

  test("lets one clean up first", async () => {
    const stop = new AbortController();
    const output = await bash(
      workspace,
      {
        command:
          "trap 'echo cleaned; exit 3' TERM; echo ready; while true; do sleep 0.05; done",
      },
      { signal: stop.signal, onOutput: () => stop.abort() },
    );

    expect(output).toMatchObject({ stdout: "ready\ncleaned\n", exitCode: 3 });
  });

  test("a timeout ends all it started too, and keeps its output", async () => {
    const seconds = uniqueSleep();
    const output = await bash(workspace, {
      command: `echo before; sleep ${seconds} & sleep ${seconds}`,
      timeoutMs: 300,
    });

    expect(output).toMatchObject({ stdout: "before\n", timedOut: true });
    expect(output.stopped).toBeUndefined();
    expect(await waitUntilGone(`sleep ${seconds}`)).toBe(true);
  });

  test("a command that leaves something running doesn't wait for it", async () => {
    const seconds = uniqueSleep();
    const started = performance.now();
    const output = await bash(workspace, {
      command: `sleep ${seconds} & echo $!`,
    });

    expect(performance.now() - started).toBeLessThan(5_000);
    expect(output.exitCode).toBe(0);
    expect(await isRunning(`sleep ${seconds}`)).toBe(true);
    process.kill(Number(output.stdout), "SIGKILL");
  });
});

describe("a command in the background", () => {
  const options = () => ({ background });

  async function start(command: string): Promise<string> {
    const output = await bash(
      workspace,
      { command, runInBackground: true },
      options(),
    );
    expect(output.exitCode).toBeNull();
    if (output.backgroundId === undefined) {
      throw new Error("It has no id");
    }
    return output.backgroundId;
  }

  test("goes on, and each read has only what is new", async () => {
    const id = await start(
      "echo up; until [ -e go ]; do sleep 0.05; done; echo went; exit 4",
    );
    expect(await bashOutput(workspace, { id }, options())).toEqual({
      output: "",
      running: true,
      exitCode: null,
      truncated: false,
    });

    const waiting = bashOutput(workspace, { id, waitMs: 10_000 }, options());
    await Bun.write(path.join(workspace, "go"), "");

    expect(await waiting).toEqual({
      output: "went\n",
      running: false,
      exitCode: 4,
      truncated: false,
    });
  });

  test("shows at once what it printed as it started", async () => {
    const output = await bash(
      workspace,
      { command: "echo listening; sleep 30", runInBackground: true },
      options(),
    );

    expect(output).toMatchObject({ stdout: "listening\n", exitCode: null });
  });

  test("one that fails at once is reported as any other", async () => {
    const output = await bash(
      workspace,
      { command: "echo no such port; exit 7", runInBackground: true },
      options(),
    );

    expect(output).toMatchObject({ stdout: "no such port\n", exitCode: 7 });
    expect(output.backgroundId).toBeUndefined();
  });

  test("is stopped with all it started", async () => {
    const seconds = uniqueSleep();
    const id = await start(`sleep ${seconds} & sleep ${seconds}`);

    const output = await bashOutput(workspace, { id, stop: true }, options());

    expect(output.running).toBe(false);
    expect(await waitUntilGone(`sleep ${seconds}`)).toBe(true);
  });

  test("ends when the CLI closes, and is then unknown", async () => {
    const seconds = uniqueSleep();
    const id = await start(`sleep ${seconds}`);

    background.closeAll();

    expect(await waitUntilGone(`sleep ${seconds}`)).toBe(true);
    await expect(bashOutput(workspace, { id }, options())).rejects.toThrow(
      `No background command ${id}`,
    );
  });

  test("keeps the newest output when nobody reads it", async () => {
    const id = await start(
      "head -c 200000 /dev/zero | tr '\\0' a; echo; echo last; sleep 30",
    );
    const again = await start(
      "sleep 1.2; head -c 200000 /dev/zero | tr '\\0' a; echo last; sleep 30",
    );
    await Bun.sleep(700);

    const output = await bashOutput(workspace, { id: again }, options());

    expect(id).not.toBe(again);
    expect(output.truncated).toBe(true);
    expect(output.output).toHaveLength(64 * 1024);
    expect(output.output.endsWith("last\n")).toBe(true);
  });

  test("stopping the wait leaves the command running", async () => {
    const id = await start("sleep 30");
    const stop = new AbortController();
    const waiting = bashOutput(
      workspace,
      { id, waitMs: 20_000 },
      { background, signal: stop.signal },
    );
    stop.abort();

    expect((await waiting).running).toBe(true);
  });
});
