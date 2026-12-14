import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createGuardedRunTool } from "../client";
import type { Mode } from "../modes";
import {
  createPermissions,
  type PermissionAnswer,
  PermissionDeniedError,
  type PermissionRequest,
} from "./permissions";
import type { PermissionRule } from "./rule";

let workspace: string;

beforeEach(async () => {
  workspace = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-ask-")),
  );
  await mkdir(path.join(workspace, "dist"));
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

function setUp(
  answer: PermissionAnswer,
  {
    neverAsks = false,
    mode = "build",
  }: { neverAsks?: boolean; mode?: Mode } = {},
) {
  const asked: PermissionRequest[] = [];
  const steps: string[] = [];
  const rules: PermissionRule[] = [];
  const permissions = createPermissions({
    workspaceRoot: workspace,
    rules: () => rules,
    ask: async (request) => {
      asked.push(request);
      steps.push("asked");
      return answer;
    },
    remember: (_scope, added) => rules.push(...added),
    neverAsks,
  });
  const run = createGuardedRunTool({
    workspaceRoot: workspace,
    mode,
    permissions,
    checkpoints: {
      async record(_tool, _input, runTool) {
        steps.push("recorded");
        return runTool();
      },
    },
  });
  return { asked, steps, rules, run };
}

const distExists = () =>
  Bun.file(path.join(workspace, "dist"))
    .stat()
    .then(
      () => true,
      () => false,
    );

const remove = { command: "rm -rf dist" };

test("a denied command doesn't run, and the model hears what to do", async () => {
  const { run, steps } = setUp({ allow: "no", feedback: "use bun clean" });

  const attempt = run("bash", remove);

  await expect(attempt).rejects.toThrow(PermissionDeniedError);
  await expect(attempt).rejects.toThrow("Do this instead: use bun clean");
  expect(await distExists()).toBe(true);
  expect(steps).toEqual(["asked"]);
});

test("allowing once asks before recording, and again the next time", async () => {
  const { run, asked, steps } = setUp({ allow: "once" });

  await run("bash", remove);
  expect(await distExists()).toBe(false);
  // Otherwise files the user saves while deciding would count as the agent's.
  expect(steps).toEqual(["asked", "recorded"]);

  await run("bash", remove);
  expect(asked).toHaveLength(2);
});

test("always allows that command, and not others", async () => {
  const { run, asked, rules } = setUp({ allow: "project" });

  await run("bash", remove);
  await run("bash", remove);
  expect(asked).toHaveLength(1);
  expect(rules).toEqual([
    { effect: "allow", tool: "bash", match: "rm -rf dist" },
  ]);

  await run("bash", { command: "rm -rf src" });
  expect(asked).toHaveLength(2);
});

test("without questions it runs what it would ask about, not the rest", async () => {
  const { run, asked } = setUp(
    { allow: "no", feedback: null },
    { neverAsks: true },
  );

  await run("bash", remove);
  expect(await distExists()).toBe(false);
  expect(asked).toHaveLength(0);
  await expect(run("bash", { command: "sudo ls" })).rejects.toThrow(
    "newcode refused `sudo ls`",
  );
});

test("a tool the mode lacks is refused without a question", async () => {
  const { run, asked } = setUp({ allow: "once" }, { mode: "plan" });

  await expect(run("bash", remove)).rejects.toThrow("not available in plan");
  expect(asked).toHaveLength(0);
});
