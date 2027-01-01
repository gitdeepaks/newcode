import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createFileReads, createGuardedRunTool } from "../client";
import {
  createPermissions,
  type PermissionAnswer,
  PermissionDeniedError,
  type PermissionRequest,
} from "../permissions/permissions";
import type { PermissionRule } from "../permissions/rule";
import { createSandbox, type Sandbox } from "./sandbox";
import { SECRET_MARK } from "./secret-marks";

/** What must never reach the model or a commit without a yes. */
const SECRET = "KEY=stand-in-for-a-secret\n";
const isMac = process.platform === "darwin";

let base: string;
let workspace: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-secret-")));
  workspace = path.join(base, "ws");
  await mkdir(workspace);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  await writeFile(inside("a.ts"), "one\n");
  git("add", "a.ts");
  git("commit", "-q", "-m", "first");
});
afterEach(() => rm(base, { recursive: true, force: true }));

const inside = (file: string) => path.join(workspace, file);

function git(...args: string[]): string {
  const ran = Bun.spawnSync(["git", ...args], {
    cwd: workspace,
    env: withoutGitEnv(),
  });
  if (ran.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${ran.stderr.toString()}`);
  }
  return ran.stdout.toString().trim();
}

/** A secret under another name, as the sandbox's mark leaves it. */
async function addMarked(file: string, content = SECRET) {
  await rm(inside(file), { force: true });
  await writeFile(inside(file), content);
  await chmod(inside(file), 0o600 | SECRET_MARK);
}

function setUp({
  answer = { allow: "no", feedback: null },
  neverAsks = false,
  sandbox = { isOn: false, reason: "tests" },
  onAsk = async () => {},
}: {
  answer?: PermissionAnswer;
  neverAsks?: boolean;
  sandbox?: Sandbox;
  onAsk?: () => Promise<void>;
} = {}) {
  const asked: PermissionRequest[] = [];
  const rules: PermissionRule[] = [];
  const permissions = createPermissions({
    workspaceRoot: workspace,
    rules: () => rules,
    ask: async (request) => {
      asked.push(request);
      await onAsk();
      return answer;
    },
    remember: (_scope, added) => rules.push(...added),
    neverAsks,
    sandboxed: true,
  });
  const run = createGuardedRunTool({
    workspaceRoot: workspace,
    mode: "build",
    sandbox,
    reads: createFileReads(),
    repeatedCalls: null,
    permissions,
    checkpoints: { record: (_tool, _input, runTool) => runTool() },
  });
  /** What the model gets, whether the call went well or not. */
  async function told(tool: string, input: unknown): Promise<string> {
    try {
      return JSON.stringify(await run(tool, input));
    } catch (error) {
      return String(error);
    }
  }
  return { asked, rules, run, told };
}

describe("a secret under another name, known by its mark", () => {
  test("is asked about by each tool that shows a file, and kept after a no", async () => {
    await addMarked("notes.txt");
    const { asked, told } = setUp();
    for (const [tool, input] of [
      ["read_file", { path: "notes.txt" }],
      ["edit_file", { path: "notes.txt", oldString: "x", newString: "y" }],
      [
        "multi_edit",
        { path: "notes.txt", edits: [{ oldString: "x", newString: "y" }] },
      ],
      ["write_file", { path: "notes.txt", content: "y" }],
      ["git_diff", { path: "notes.txt" }],
      [
        "apply_patch",
        {
          patch:
            "*** Begin Patch\n*** Update File: notes.txt\n@@\n-x\n+y\n*** End Patch",
        },
      ],
    ] as const) {
      const before = asked.length;
      expect(await told(tool, input)).not.toContain("stand-in");
      expect([tool, asked.length - before]).toEqual([tool, 1]);
      expect(asked.at(-1)?.questions).toMatchObject([
        { text: "notes.txt", needsAnswer: "secret" },
      ]);
    }
    expect(await readFile(inside("notes.txt"), "utf8")).toBe(SECRET);
  });

  test("isn't shown under --yolo, where nobody can be asked", async () => {
    await addMarked("notes.txt");
    const { asked, run } = setUp({ neverAsks: true });
    await expect(run("read_file", { path: "notes.txt" })).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(asked).toEqual([]);
  });

  test("is read after a yes, which also covers its edits", async () => {
    await addMarked("notes.txt");
    const { asked, run } = setUp({ answer: { allow: "session" } });
    expect(await run("read_file", { path: "notes.txt" })).toMatchObject({
      content: SECRET,
    });
    await run("edit_file", {
      path: "notes.txt",
      oldString: "stand-in",
      newString: "new",
    });
    expect(await run("read_file", { path: "notes.txt" })).toBeDefined();
    expect(asked).toHaveLength(1);
    // Still a secret for the next command in the sandbox.
    expect((await stat(inside("notes.txt"))).mode & SECRET_MARK).not.toBe(0);
  });

  test("keeps its mark when a patch moves it", async () => {
    await addMarked("notes.txt");
    const { run } = setUp({ answer: { allow: "session" } });
    await run("read_file", { path: "notes.txt" });
    await run("apply_patch", {
      patch:
        "*** Begin Patch\n*** Update File: notes.txt\n*** Move to: moved.txt\n@@\n-KEY=stand-in-for-a-secret\n+KEY=stand-in-2\n*** End Patch",
    });
    expect((await stat(inside("moved.txt"))).mode & SECRET_MARK).not.toBe(0);
  });

  test("a file swapped for one after the question isn't shown", async () => {
    await writeFile(inside("plain.txt"), "nothing\n");
    const { asked, rules, told } = setUp({
      answer: { allow: "once" },
      onAsk: () => addMarked("plain.txt"),
    });
    // Asked about for another reason, so the yes isn't one for a secret.
    rules.push({ effect: "ask", tool: "read_file", match: "plain.txt" });
    expect(await told("read_file", { path: "plain.txt" })).toContain(
      "may hold secrets",
    );
    expect(asked).toHaveLength(1);
  });

  test("a search leaves it out and names it, and a normal file stays in", async () => {
    await addMarked("notes.txt");
    await writeFile(inside("b.ts"), "KEY\n");
    const { asked, run } = setUp();
    for (const where of [{}, { path: "." }, { glob: "*.{ts,txt}" }]) {
      expect(await run("grep", { pattern: "KEY", ...where })).toEqual({
        matches: [{ path: "b.ts", line: 1, text: "KEY" }],
        truncated: false,
        skipped: { files: ["notes.txt"], fileCount: 1 },
      });
    }
    expect(await run("grep", { pattern: "KEY", path: "notes.txt" })).toEqual({
      matches: [],
      truncated: false,
      skipped: { files: ["notes.txt"], fileCount: 1 },
    });
    expect(asked).toEqual([]);
  });

  test("git_diff leaves it out and names it, for a file git knows", async () => {
    await addMarked("a.ts");
    const { run, told } = setUp();
    expect(await run("git_diff", {})).toMatchObject({
      diff: "",
      skipped: { files: ["a.ts"] },
    });
    git("add", "a.ts");
    expect(await told("git_diff", { staged: true })).not.toContain("stand-in");
  });
});

test.if(isMac)(
  "a secret that a command renamed is one for every tool",
  async () => {
    await writeFile(inside(".env"), SECRET);
    await writeFile(inside("b.ts"), "KEY\n");
    const sandbox = createSandbox({
      workspace,
      enabled: true,
      cacheDir: path.join(base, "cache"),
      home: path.join(base, "home"),
      tempDirs: [],
    });
    const { asked, run, told } = setUp({ sandbox });
    expect(
      await run("bash", { command: "mv .env notes.txt; cat notes.txt b.ts" }),
    ).toMatchObject({ stdout: "KEY\n" });

    expect(await told("read_file", { path: "notes.txt" })).not.toContain(
      "stand-in",
    );
    expect(asked).toHaveLength(1);
    expect(await run("grep", { pattern: "KEY" })).toMatchObject({
      matches: [{ path: "b.ts" }],
      skipped: { files: ["notes.txt"] },
    });
    const committed = await told("git_commit", {
      message: "notes",
      files: ["notes.txt", "b.ts"],
    });
    expect(committed).toContain("Left out notes.txt");
    expect(git("show", "--format=", "--name-only", "HEAD")).toBe("b.ts");
    // A file made from nothing secret is a normal one, whatever it is called.
    await run("bash", { command: "mv b.ts c.ts && echo more >> c.ts" });
    await run("read_file", { path: "c.ts" });
    await run("edit_file", { path: "c.ts", oldString: "more", newString: "x" });
    expect(asked).toHaveLength(1);
  },
);
