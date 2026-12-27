import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { scoreTask } from "./score";
import type { EvalTask } from "./task";
import { FAILING_TEST, PASSING_TEST, writeTree } from "./test-helpers";

function task(overrides: Partial<EvalTask> = {}): EvalTask {
  return {
    id: "demo",
    title: "Demo",
    turns: ["Do the thing."],
    solutionDeletes: [],
    remote: false,
    allowsSecretFiles: false,
    solutionCommands: [],
    mode: "build",
    testCommand: ["bun", "test"],
    targets: [],
    timeoutMs: 600_000,
    maxRequests: 40,
    testTimeoutMs: 30_000,
    dir: "/unused",
    fixtureDir: "/unused/fixture",
    checksDir: null,
    solutionDir: null,
    ...overrides,
  };
}

describe("scoreTask", () => {
  test("passes when the test command exits 0", async () => {
    const workDir = await writeTree({ "a.test.ts": PASSING_TEST });

    const score = await scoreTask(task(), workDir);

    expect(score).toMatchObject({ passed: true, exitCode: 0, timedOut: false });
  });

  test("fails when the test command exits non-zero", async () => {
    const workDir = await writeTree({
      "a.test.ts": PASSING_TEST,
      "b.test.ts": FAILING_TEST,
    });

    const score = await scoreTask(task(), workDir);

    expect(score).toMatchObject({
      passed: false,
      exitCode: 1,
      timedOut: false,
    });
    expect(score.outputTail).toContain("fails");
  });

  test("copies the checks over the work dir before running", async () => {
    const workDir = await writeTree({ "a.test.ts": PASSING_TEST });
    const checksDir = await writeTree({ "a.test.ts": FAILING_TEST });

    const score = await scoreTask(task({ checksDir }), workDir);

    // The agent's passing copy was replaced by the hidden failing one.
    expect(score.passed).toBe(false);
    expect(await readFile(join(workDir, "a.test.ts"), "utf8")).toBe(
      FAILING_TEST,
    );
  });

  test("fails and reports a timeout when the command runs too long", async () => {
    const workDir = await writeTree({});

    const score = await scoreTask(
      task({ testCommand: ["sleep", "5"], testTimeoutMs: 200 }),
      workDir,
    );

    expect(score).toMatchObject({
      passed: false,
      exitCode: null,
      timedOut: true,
    });
  });

  test("does not pass the harness's API keys to fixture code", async () => {
    const workDir = await writeTree({
      "env.test.ts": `import { expect, test } from "bun:test";
test("no keys", () => {
  expect(process.env.EVAL_SECRET_PROBE).toBeUndefined();
});
`,
    });
    process.env.EVAL_SECRET_PROBE = "should-not-leak";

    try {
      const score = await scoreTask(task(), workDir);
      expect(score.passed).toBe(true);
    } finally {
      delete process.env.EVAL_SECRET_PROBE;
    }
  });
});
