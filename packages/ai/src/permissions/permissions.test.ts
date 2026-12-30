import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createFileReads, createGuardedRunTool } from "../client";
import type { Mode } from "../modes";
import { createSandbox, type Sandbox } from "../sandbox/sandbox";
import { bashOutput } from "../tools/specs";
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
    sandbox = { isOn: false, reason: "tests" },
    sandboxed = true,
  }: {
    neverAsks?: boolean;
    mode?: Mode;
    /** Where commands run. */
    sandbox?: Sandbox;
    /** What the permissions are told; true leaves the questions as before. */
    sandboxed?: boolean;
  } = {},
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
    sandboxed,
  });
  const run = createGuardedRunTool({
    workspaceRoot: workspace,
    mode,
    sandbox,
    reads: createFileReads(),
    repeatedCalls: null,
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

describe("the sandbox (ADR-0017)", () => {
  /** A real one on macOS; outside the Workspace is a folder next to it. */
  async function sandboxed(answer: PermissionAnswer, neverAsks = false) {
    const outside = `${workspace}-outside`;
    await mkdir(outside);
    const sandbox = createSandbox({
      workspace,
      enabled: true,
      cacheDir: path.join(workspace, ".cache"),
      // Not the whole of the temporary folder, which holds `outside`.
      tempDirs: [path.join(workspace, "dist")],
    });
    return {
      ...setUp(answer, { sandbox, sandboxed: sandbox.isOn, neverAsks }),
      sandbox,
      outside,
      writeOutside: `echo a > ${outside}/made && echo written`,
    };
  }
  afterEach(() => rm(`${workspace}-outside`, { recursive: true, force: true }));

  test.skipIf(process.platform !== "darwin")(
    "a command stopped by it says so, for the model",
    async () => {
      const { run, asked, writeOutside } = await sandboxed({ allow: "once" });
      const output = bashOutput.parse(
        await run("bash", { command: writeOutside }),
      );
      expect(output.exitCode).not.toBe(0);
      expect(output.stderr).toContain("stopped by newcode's sandbox");
      expect(output.stderr).toContain("outsideSandbox");
      expect(asked).toHaveLength(0);
    },
  );

  test.skipIf(process.platform !== "darwin")(
    "leaving it is always asked about, and then the command runs outside",
    async () => {
      const { run, asked, writeOutside } = await sandboxed({ allow: "once" });
      const output = bashOutput.parse(
        await run("bash", {
          command: writeOutside,
          outsideSandbox: "it writes the build next to the project",
        }),
      );
      expect(output.stdout).toBe("written\n");
      expect(asked).toEqual([
        {
          tool: "bash",
          subject: writeOutside,
          questions: [
            {
              text: writeOutside,
              reason:
                "asks to run outside newcode's sandbox: it writes the build next to the project",
              canRemember: false,
            },
          ],
          canRemember: false,
          askedBy: null,
        },
      ]);
    },
  );

  test.skipIf(process.platform !== "darwin")(
    "a no keeps it inside",
    async () => {
      const { run, outside, writeOutside } = await sandboxed({
        allow: "no",
        feedback: null,
      });
      await expect(
        run("bash", { command: writeOutside, outsideSandbox: "needs it" }),
      ).rejects.toThrow(PermissionDeniedError);
      expect(await Bun.file(`${outside}/made`).exists()).toBe(false);
    },
  );

  test("--yolo never lets a command out", async () => {
    const permissions = createPermissions({
      workspaceRoot: workspace,
      rules: () => [
        { effect: "allow", tool: "bash", match: "git push origin" },
      ],
      ask: async () => ({ allow: "once" }),
      neverAsks: true,
      sandboxed: true,
    });
    await expect(
      permissions.check("bash", { command: "ls", outsideSandbox: "why not" }),
    ).rejects.toThrow("never lets a command out of the sandbox");
    // It doesn't ask about a push either, so the push stays inside.
    expect(await permissions.check("bash", { command: "git push" })).toEqual({
      outsideSandbox: false,
    });
    // Nor does a rule of the user's.
    expect(
      await permissions.check("bash", { command: "git push origin" }),
    ).toEqual({ outsideSandbox: false });
  });

  test("a push runs outside after a yes", async () => {
    const asked: PermissionRequest[] = [];
    const permissions = createPermissions({
      workspaceRoot: workspace,
      rules: () => [],
      ask: async (request) => {
        asked.push(request);
        return { allow: "once" };
      },
      sandboxed: true,
    });
    expect(await permissions.check("bash", { command: "git push" })).toEqual({
      outsideSandbox: true,
    });
    expect(
      await permissions.check("bash", { command: "git push && bun test" }),
    ).toEqual({ outsideSandbox: false });
    expect(asked).toHaveLength(2);
  });

  test("without one, more is asked, and there is nothing to leave", async () => {
    const { run, asked } = setUp({ allow: "once" }, { sandboxed: false });
    await run("bash", { command: "ls" });
    expect(asked).toHaveLength(0);
    await run("bash", { command: "true && touch made" });
    expect(asked.map(({ questions }) => questions)).toEqual([
      [
        {
          text: "touch made",
          reason: "isn't known to only read, and there is no sandbox",
          canRemember: true,
        },
      ],
    ]);
    await run("bash", { command: "ls", outsideSandbox: "no reason" });
    expect(asked).toHaveLength(1);
  });
});

describe("a file that may hold secrets", () => {
  beforeEach(async () => {
    await Bun.write(path.join(workspace, ".env"), "KEY=hidden\n");
    await Bun.write(path.join(workspace, "a.ts"), "KEY\n");
  });

  test("is read after a yes, for a subagent too", async () => {
    const { run, asked } = setUp({ allow: "once" });
    expect(await run("read_file", { path: ".env" })).toMatchObject({
      content: "KEY=hidden\n",
    });
    expect(asked).toMatchObject([{ tool: "read_file", subject: ".env" }]);
  });

  test("isn't shown by any tool after a no", async () => {
    const { run, asked } = setUp({ allow: "no", feedback: null });
    for (const [tool, input] of [
      ["read_file", { path: ".env" }],
      ["edit_file", { path: ".env", oldString: "x", newString: "y" }],
      ["write_file", { path: ".env", content: "y" }],
      ["git_diff", { path: ".env" }],
    ] as const) {
      const error = await run(tool, input).catch((error: unknown) => error);
      expect(error).toBeInstanceOf(PermissionDeniedError);
      expect(String(error)).not.toContain("hidden");
    }
    expect(asked).toHaveLength(4);
  });

  test("isn't read when no one can answer, unless a rule allows it", async () => {
    const { run, asked, rules } = setUp({ allow: "once" }, { neverAsks: true });
    await expect(run("read_file", { path: ".env" })).rejects.toThrow(
      "--yolo, so nobody can be asked",
    );
    expect(asked).toEqual([]);
    rules.push({ effect: "allow", tool: "read_file", match: ".env" });
    expect(await run("read_file", { path: ".env" })).toMatchObject({
      content: "KEY=hidden\n",
    });
  });

  test("a remembered yes covers its edits, and not another file", async () => {
    const { run, asked, rules } = setUp({ allow: "session" });
    await Bun.write(path.join(workspace, "b.key"), "k\n");
    await run("read_file", { path: ".env" });
    await run("edit_file", {
      path: ".env",
      oldString: "hidden",
      newString: "new",
    });
    expect(asked).toHaveLength(1);
    expect(rules).toEqual([
      { effect: "allow", tool: "read_file", match: ".env" },
    ]);
    await run("read_file", { path: "b.key" });
    expect(asked).toHaveLength(2);
  });

  test("under --yolo a search leaves it out too, but not what a rule asks about", async () => {
    const { run, rules } = setUp({ allow: "once" }, { neverAsks: true });
    rules.push({ effect: "ask", tool: "read_file", match: "*" });
    const search = { pattern: "KEY", glob: "{.env,a.ts}" };
    expect(await run("grep", search)).toMatchObject({
      matches: [{ path: "a.ts" }],
      skipped: { files: [".env"] },
    });
  });

  test("a search leaves out what a rule asks about", async () => {
    const { run, rules } = setUp({ allow: "once" });
    rules.push({ effect: "ask", tool: "read_file", match: "a.ts" });
    expect(await run("grep", { pattern: "KEY" })).toMatchObject({
      matches: [],
      skipped: { files: ["a.ts"] },
    });
  });

  test("a search leaves it out, and what a rule keeps back", async () => {
    const { run, asked, rules } = setUp({ allow: "once" });
    rules.push({ effect: "deny", tool: "read_file", match: "own/**" });
    await Bun.write(path.join(workspace, "own/a.txt"), "KEY\n");
    expect(await run("grep", { pattern: "KEY", path: ".env" })).toEqual({
      matches: [],
      truncated: false,
      skipped: { files: [".env"], fileCount: 1 },
    });
    expect(await run("grep", { pattern: "KEY" })).toEqual({
      matches: [{ path: "a.ts", line: 1, text: "KEY" }],
      truncated: false,
      skipped: { files: ["own/a.txt"], fileCount: 1 },
    });
    expect(asked).toEqual([]);
  });
});

describe("a secret file in git's history", () => {
  beforeEach(async () => {
    await Bun.write(path.join(workspace, ".env"), "KEY=hidden\n");
    const script =
      "git init -q && git add -Af && git -c user.name=a -c user.email=a@b.c commit -qm x && git rm -q --cached .env && git -c user.name=a -c user.email=a@b.c commit -qm y && rm .env";
    const { exitCode } = Bun.spawnSync(["bash", "-c", script], {
      cwd: workspace,
      env: withoutGitEnv(),
    });
    expect(exitCode).toBe(0);
  });
  const printing = { command: "git show HEAD~1:.env" };

  test("is printed only after a yes", async () => {
    const no = setUp({ allow: "no", feedback: null });
    await expect(no.run("bash", printing)).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(no.asked[0]?.questions[0]?.reason).toContain(".env");
    const yes = setUp({ allow: "once" });
    expect(await yes.run("bash", printing)).toMatchObject({
      stdout: "KEY=hidden\n",
    });
  });

  test("isn't printed under --yolo, and the model hears how to go on", async () => {
    const { run, asked } = setUp({ allow: "once" }, { neverAsks: true });
    await expect(run("bash", printing)).rejects.toThrow(
      "--yolo, so nobody can be asked",
    );
    await expect(run("bash", { command: "git log -p" })).rejects.toThrow(
      "':(exclude).env'",
    );
    await run("bash", { command: "git log -p -- . ':(exclude).env'" });
    expect(asked).toEqual([]);
  });
});

test("--yolo doesn't change a command file, and says what to do", async () => {
  const { run, asked } = setUp({ allow: "once" }, { neverAsks: true });
  const input = { path: ".newcode/commands/deploy.md", content: "x" };
  await expect(run("write_file", input)).rejects.toThrow(
    /--yolo.*slash commands and agents.*tell the user/s,
  );
  expect(asked).toEqual([]);
  expect(await Bun.file(path.join(workspace, input.path)).exists()).toBe(false);
});

test("a command file is written after a yes, each time", async () => {
  const { run, asked } = setUp({ allow: "once" });
  for (const name of ["a", "a"]) {
    const file = path.join(workspace, `.newcode/commands/${name}.md`);
    await rm(file, { force: true });
    await run("write_file", {
      path: `.newcode/commands/${name}.md`,
      content: "x",
    });
    expect(await Bun.file(file).text()).toBe("x");
  }
  expect(asked).toHaveLength(2);
  expect(asked[0]).toMatchObject({
    subject: ".newcode/commands/a.md",
    canRemember: false,
  });
});
