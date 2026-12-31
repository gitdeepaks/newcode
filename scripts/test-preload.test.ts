import { afterEach, beforeEach, expect, test } from "bun:test";
import { resolve } from "node:path";
import { createDecoyRepo } from "../packages/shared/src/testing/decoy-repo";

let decoy: Awaited<ReturnType<typeof createDecoyRepo>>;

beforeEach(async () => {
  decoy = await createDecoyRepo();
});
afterEach(() => decoy.remove());

// The tests that run git, and the agent tools that do, as a hook runs them.
test.each([
  "packages/ai/src/project-context/discover.test.ts",
  "packages/ai/src/client.test.ts",
])(
  "%s passes inside a git hook and leaves its repo alone",
  async (path) => {
    const before = await decoy.state();

    const proc = Bun.spawn([process.execPath, "test", path], {
      cwd: resolve(import.meta.dirname, ".."),
      env: decoy.hookEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [output, exitCode] = await Promise.all([
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(await decoy.state()).toEqual(before);
    expect(output).not.toContain("(fail)");
    expect(exitCode).toBe(0);
  },
  30_000,
);
