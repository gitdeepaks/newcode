import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import {
  CHECKPOINT_LIMITS,
  type Checkpoints,
  openCheckpoints,
} from "../checkpoints/checkpoints";
import { createFileReads, createRunTool } from "../client";
import type { FoundCheck } from "./find-checks";
import type { Checks } from "./result";
import {
  type AllowChecks,
  createTurnChecker,
  type TurnEnd,
} from "./turn-checker";

let sandbox: string;
let root: string;
let opened: Checkpoints[];

beforeEach(async () => {
  sandbox = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-check-")),
  );
  root = path.join(sandbox, "repo");
  opened = [];
  await mkdir(root);
});
afterEach(async () => {
  for (const checkpoints of opened) {
    checkpoints.close();
  }
  await rm(sandbox, { recursive: true, force: true });
});

async function put(files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) {
    await Bun.write(path.join(root, file), content);
  }
}

/** A project whose scripts are these shell commands. */
function scripts(scripts: Record<string, string>) {
  return put({
    "bun.lock": "",
    "package.json": JSON.stringify({ scripts }),
  });
}

/**
 * Plays a Session: `turn` is a user's message, `bash` a tool call, and `stop`
 * the model stopping, whose result then goes into the history.
 */
function open({
  allow = async () => "allow",
  timeLimitMs = 20_000,
  limits = {},
}: {
  allow?: AllowChecks;
  timeLimitMs?: number;
  limits?: Partial<typeof CHECKPOINT_LIMITS>;
} = {}) {
  const checkpoints = openCheckpoints({
    workspaceRoot: root,
    sessionId: "s",
    dir: path.join(sandbox, "data"),
    limits: { ...CHECKPOINT_LIMITS, ...limits },
  });
  opened.push(checkpoints);
  const checker = createTurnChecker({
    workspaceRoot: root,
    checkpoints,
    allow,
    timeLimitMs,
    sandbox: { isOn: false, reason: "tests" },
  });
  const runTool = createRunTool({
    workspaceRoot: root,
    mode: "build",
    sandbox: { isOn: false, reason: "tests" },
    reads: createFileReads(),
  });
  let earlierTurns: Checks[] = [];
  let thisTurn: Checks[] = [];
  return {
    checkpoints,
    turn() {
      checkpoints.beginTurn("Go");
      earlierTurns = [...earlierTurns, ...thisTurn];
      thisTurn = [];
    },
    bash(command: string) {
      const input = { command };
      return checkpoints.record("bash", input, () => runTool("bash", input));
    },
    write(file: string, content: string) {
      const input = { path: file, content };
      return checkpoints.record("write_file", input, () =>
        runTool("write_file", input),
      );
    },
    async stop({
      end = "model",
      signal = new AbortController().signal,
      onRun,
    }: {
      end?: TurnEnd;
      signal?: AbortSignal;
      onRun?: (command: string) => void;
    } = {}) {
      const checks = await checker.check({
        end,
        history: { earlierTurns, thisTurn },
        sessionCredits: null,
        signal,
        ...(onRun === undefined ? {} : { onRun }),
      });
      if (checks !== null) {
        thisTurn = [...thisTurn, checks];
      }
      return checks;
    },
  };
}

const outcomes = (checks: Checks | null) =>
  checks?.runs.map(({ command, outcome }) => `${command}: ${outcome}`);

const summary = (pass: number, fail: number) =>
  `echo ' ${pass} pass'; echo ' ${fail} fail'; echo 'Ran ${pass + fail} tests across 1 file.'; exit ${fail === 0 ? 0 : 1}`;

test("runs what the project has once files changed, and names what it lacks", async () => {
  await scripts({ typecheck: "true", test: summary(12, 0) });
  const session = open();
  session.turn();
  await session.bash("echo x > a.ts");
  const ran: string[] = [];

  const checks = await session.stop({ onRun: (command) => ran.push(command) });

  expect(outcomes(checks)).toEqual([
    "bun run typecheck: passed",
    "bun run test: passed",
  ]);
  expect(checks).toMatchObject({
    missing: ["lint"],
    notRun: null,
    sentBack: false,
    mayHaveMissed: false,
  });
  expect(checks?.runs[1]?.tests).toEqual({ passed: 12, failed: 0, skipped: 0 });
  expect(ran).toEqual(["bun run typecheck", "bun run test"]);
});

test("says nothing when no file changed, or it was put back", async () => {
  await scripts({ test: "true" });
  await put({ "a.ts": "a" });
  const session = open();

  session.turn();
  await session.bash("cat a.ts");
  expect(await session.stop()).toBeNull();

  session.turn();
  await session.bash("echo b > a.ts");
  await session.bash("printf a > a.ts");
  expect(await session.stop()).toBeNull();
});

test("a failure goes back twice, and only if files changed in between", async () => {
  await scripts({ test: "cat status; exit $(cat status)" });
  const session = open();
  session.turn();
  await session.bash("echo 1 > status");

  const first = await session.stop();
  expect(first).toMatchObject({ sentBack: true });
  expect(first?.runs[0]).toMatchObject({
    outcome: "failed",
    before: null,
    output: expect.stringContaining("1"),
  });

  expect(await session.stop()).toBeNull();

  await session.bash("echo 2 > status");
  expect(await session.stop()).toMatchObject({ sentBack: true });
  await session.bash("echo 3 > status");
  expect(await session.stop()).toMatchObject({ sentBack: false });

  session.turn();
  await session.bash("echo 4 > status");
  expect(await session.stop()).toMatchObject({ sentBack: true });
});

test("a fix that works ends in a pass", async () => {
  await scripts({ test: "exit $(cat status)" });
  const session = open();
  session.turn();
  await session.bash("echo 1 > status");
  await session.stop();
  await session.bash("echo 0 > status");

  const checks = await session.stop();

  expect(outcomes(checks)).toEqual(["bun run test: passed"]);
  expect(checks?.sentBack).toBe(false);
});

test("later failures are compared with the last result before them", async () => {
  await scripts({ test: "sh ./run.sh" });
  const session = open();
  async function turnWith(passed: number, failed: number) {
    session.turn();
    await session.write("run.sh", summary(passed, failed));
    const checks = await session.stop();
    return { ...checks?.runs[0], sentBack: checks?.sentBack };
  }

  // Nothing to compare with yet.
  expect(await turnWith(13, 1)).toMatchObject({ before: null, sentBack: true });
  // No worse: the line lists it, but fixing it isn't this turn's business.
  expect(await turnWith(20, 1)).toMatchObject({
    before: { outcome: "failed", problems: 1 },
    sentBack: false,
  });
  expect(await turnWith(20, 3)).toMatchObject({
    before: { outcome: "failed", problems: 1 },
    sentBack: true,
  });
  expect(await turnWith(23, 0)).toMatchObject({ outcome: "passed" });
  expect(await turnWith(22, 1)).toMatchObject({
    before: { outcome: "passed" },
    sentBack: true,
  });
});

test("an old failure without a count goes back: it may have got worse", async () => {
  await scripts({ lint: "echo bad; exit 1" });
  const session = open();
  session.turn();
  await session.bash("echo 1 > a.ts");
  await session.stop();
  session.turn();
  await session.bash("echo 2 > a.ts");

  expect(await session.stop()).toMatchObject({
    sentBack: true,
    runs: [{ before: { outcome: "failed", problems: null } }],
  });
});

test("running out of time is not a failure, and stops what was started", async () => {
  await scripts({
    lint: "true",
    typecheck: "sh -c 'sleep 3; echo late > late.txt' & wait",
    test: "true",
  });
  const session = open({ timeLimitMs: 1_000 });
  session.turn();
  await session.bash("echo x > a.ts");
  const startedAt = Date.now();

  const checks = await session.stop();

  expect(outcomes(checks)).toEqual([
    "bun run lint: passed",
    "bun run typecheck: timed-out",
    "bun run test: no-time",
  ]);
  expect(checks?.sentBack).toBe(false);
  expect(Date.now() - startedAt).toBeLessThan(2_900);
  await Bun.sleep(3_000 - (Date.now() - startedAt) + 500);
  expect(await Bun.file(path.join(root, "late.txt")).exists()).toBe(false);
}, 15_000);

test("the user can skip, and a failure before that isn't sent back", async () => {
  await scripts({ lint: "exit 1", typecheck: "sleep 10", test: "true" });
  const session = open();
  session.turn();
  await session.bash("echo x > a.ts");
  const skip = new AbortController();

  const checks = await session.stop({
    signal: skip.signal,
    onRun: (command) => {
      if (command === "bun run typecheck") {
        setTimeout(() => skip.abort(), 100);
      }
    },
  });

  expect(outcomes(checks)).toEqual([
    "bun run lint: failed",
    "bun run typecheck: skipped",
    "bun run test: skipped",
  ]);
  expect(checks?.sentBack).toBe(false);
});

test("a command that ignores being stopped is killed", async () => {
  await scripts({ test: "trap '' TERM; while true; do sleep 0.1; done" });
  const session = open({ timeLimitMs: 300 });
  session.turn();
  await session.bash("echo x > a.ts");

  expect(outcomes(await session.stop())).toEqual(["bun run test: timed-out"]);
}, 10_000);

test("something left running in the background doesn't hold up the result", async () => {
  await scripts({ test: "sleep 30 & echo done" });
  const session = open();
  session.turn();
  await session.bash("echo x > a.ts");
  const startedAt = Date.now();

  expect(outcomes(await session.stop())).toEqual(["bun run test: passed"]);
  expect(Date.now() - startedAt).toBeLessThan(10_000);
}, 20_000);

test("files a check changes are named, and /undo puts them back", async () => {
  await scripts({ lint: "echo fixed > a.ts; echo new > made.snap" });
  await put({ "a.ts": "original\n" });
  const session = open();
  session.turn();
  await session.bash("echo agent > a.ts");

  const checks = await session.stop();

  expect(checks?.runs[0]).toMatchObject({
    outcome: "passed",
    changed: { paths: ["a.ts", "made.snap"], total: 2 },
    changesKnown: true,
  });
  // Its own changes are no reason to check again.
  expect(await session.stop()).toBeNull();
  expect(await session.checkpoints.undo()).toMatchObject({
    outcome: "undone",
    restored: ["a.ts"],
    deleted: ["made.snap"],
  });
  expect(await Bun.file(path.join(root, "a.ts")).text()).toBe("original\n");
});

test("in a folder too big to record, it says what it can't see", async () => {
  await scripts({ lint: "echo x > unseen.ts" });
  const session = open({ limits: { maxFiles: 1 } });
  session.turn();
  await session.bash("echo unseen > b.ts");
  expect(await session.stop()).toBeNull();

  await session.write("a.ts", "x");
  const checks = await session.stop();

  expect(checks?.mayHaveMissed).toBe(true);
  expect(checks?.runs[0]).toMatchObject({
    outcome: "passed",
    changed: { total: 0 },
    changesKnown: false,
  });
});

test.each([
  [
    "no-tests",
    "echo ' 0 pass'; echo ' 2 skip'; echo 'Ran 2 tests across 1 file.'",
  ],
  ["no-tests", "echo 'No tests found, exiting with code 1'; exit 1"],
  ["not-installed", "surely-not-a-program"],
  ["failed", `(${summary(3, 2)}) || true`],
  ["failed", "echo ' 3 pass'; echo 'Ran 3 tests across 1 file.'; exit 1"],
] as const)("reads %s from: %s", async (outcome, script) => {
  await scripts({ test: script });
  const session = open();
  session.turn();
  await session.bash("echo x > a.ts");

  expect(outcomes(await session.stop())).toEqual([`bun run test: ${outcome}`]);
});

test("a program that isn't there, and one in the project's folder", async () => {
  await put({
    "api/pytest.ini": "",
    "api/venv/bin/pytest": "#!/bin/sh\nexit 5",
  });
  await chmod(path.join(root, "api/venv/bin/pytest"), 0o755);
  const session = open();
  session.turn();
  await session.bash("echo x > api/a.py");

  expect(outcomes(await session.stop())).toEqual(["venv/bin/pytest: no-tests"]);

  await session.bash("chmod -x api/venv/bin/pytest; echo y > api/a.py");
  expect(outcomes(await session.stop())).toEqual([
    "venv/bin/pytest: not-installed",
  ]);
});

test.each([
  ["stopped", "stopped"],
  ["cut-off", "cut-off"],
  ["error", "error"],
] as const)("after a turn that was %s nothing runs", async (end, notRun) => {
  await scripts({ test: "touch ran" });
  const session = open();
  session.turn();
  await session.bash("echo x > a.ts");

  expect(await session.stop({ end })).toMatchObject({
    runs: [],
    notRun,
    sentBack: false,
  });
  expect(await Bun.file(path.join(root, "ran")).exists()).toBe(false);
});

test("a downloaded package's own scripts are no checks of the project", async () => {
  await scripts({ test: "true" });
  const install = (name: string) =>
    `mkdir -p node_modules/${name}; echo x > node_modules/${name}/index.js; ` +
    `echo '{"scripts":{"lint":"false"}}' > node_modules/${name}/package.json`;
  // No .gitignore yet, so git sees the packages as the project's files.
  await Bun.$`git init -q`.cwd(root).env(withoutGitEnv());
  const session = open();
  session.turn();
  await session.bash(install("ms"));
  expect(await session.stop()).toBeNull();

  await session.bash(`${install("zod")}; echo x > a.ts`);
  const checks = await session.stop();
  expect(outcomes(checks)).toEqual(["bun run test: passed"]);
  expect(checks?.missing).toEqual(["lint", "typecheck"]);
});

test("text files need no check, and a project may have none", async () => {
  const session = open();
  session.turn();
  await session.bash("echo x > README.md; echo y > notes.txt");
  expect(await session.stop()).toMatchObject({ notRun: "text-only" });

  await session.bash("echo x > a.ts");
  expect(await session.stop()).toMatchObject({ notRun: "none-found" });
});

test.each([
  ["deny", "off"],
  ["not-now", "not-allowed"],
] as const)("with the answer %s nothing runs", async (answer, notRun) => {
  await scripts({ test: "touch ran" });
  const asked: (readonly FoundCheck[])[] = [];
  const session = open({
    allow: async (checks) => {
      asked.push(checks);
      return answer;
    },
  });
  session.turn();
  await session.bash("echo x > a.ts");

  expect(await session.stop()).toMatchObject({ runs: [], notRun });
  expect(asked).toMatchObject([
    [{ command: "bun run test", script: "touch ran" }],
  ]);
  expect(await Bun.file(path.join(root, "ran")).exists()).toBe(false);
});

test("checks get no input and know they aren't watched", async () => {
  await scripts({ test: 'cat; echo "CI=$CI"; exit 1' });
  const session = open();
  session.turn();
  await session.bash("echo x > a.ts");

  expect((await session.stop())?.runs[0]?.output).toContain("CI=1");
});
