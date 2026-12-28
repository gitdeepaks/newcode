import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentLimits } from "../definitions/agent-definition";
import { withLimits } from "./limits";
import {
  createPermissions,
  PermissionDeniedError,
  type PermissionRequest,
} from "./permissions";
import type { PermissionRule } from "./rule";

let workspace: string;

beforeEach(async () => {
  workspace = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-limits-")),
  );
  await mkdir(path.join(workspace, "docs/adr"), { recursive: true });
  await mkdir(path.join(workspace, "src"));
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

function limited(limits: AgentLimits, rules: PermissionRule[] = []) {
  const asked: PermissionRequest[] = [];
  const permissions = withLimits(
    createPermissions({
      workspaceRoot: workspace,
      rules: () => rules,
      ask: async (request) => {
        asked.push(request);
        return { allow: "once" };
      },
      sandboxed: true,
    }),
    limits,
    workspace,
  );
  /** "runs", or why not, as the model reads it. */
  async function check(tool: string, input: object): Promise<string> {
    try {
      await permissions.check(tool, input);
      return "runs";
    } catch (error) {
      if (error instanceof PermissionDeniedError) {
        return error.message;
      }
      throw error;
    }
  }
  return { asked, check };
}

const DOCS: AgentLimits = { edit: ["docs/adr/**", "GLOSSARY.md"] };
const patch = (...lines: string[]) => ({
  patch: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n"),
});

describe("the only paths it may change", () => {
  test.each<[string, object]>([
    ["write_file", { path: "docs/adr/0001-x.md", content: "x" }],
    ["edit_file", { path: "./docs/adr/../../GLOSSARY.md" }],
    ["delete_file", { path: "docs/adr/0001-x.md" }],
    ["apply_patch", patch("*** Add File: docs/adr/a.md", "+x")],
    ["read_file", { path: "src/a.ts" }],
    ["bash", { command: "ls src" }],
  ])("%s %p runs, and isn't asked about", async (tool, input) => {
    const { asked, check } = limited(DOCS);
    expect(await check(tool, input)).toBe("runs");
    expect(asked).toEqual([]);
  });

  test.each<[string, object]>([
    ["write_file", { path: "src/a.ts", content: "x" }],
    ["edit_file", { path: "docs/adr/../../src/a.ts" }],
    ["multi_edit", { path: "docs/other.md" }],
    ["delete_file", { path: "README.md" }],
    // One of its files is enough.
    [
      "apply_patch",
      patch("*** Add File: docs/adr/a.md", "+x", "*** Delete File: src/a.ts"),
    ],
    // Its name fits, and it leads elsewhere.
    ["write_file", { path: "docs/adr/out/a.ts", content: "x" }],
    // A path that would be asked about: the user isn't bothered with it.
    ["write_file", { path: ".git/config", content: "x" }],
  ])("%s %p is refused, and nobody is asked", async (tool, input) => {
    await symlink("../../src", path.join(workspace, "docs/adr/out"));
    const { asked, check } = limited(DOCS);
    const said = await check(tool, input);
    expect(said).toStartWith("Not run.");
    expect(said).toContain("docs/adr/**");
    expect(asked).toEqual([]);
  });
});

describe("a link that fits, but leads out of the project", () => {
  const input = { path: "docs/adr/out/a.ts", content: "x" };
  const patched = patch("*** Add File: docs/adr/out/a.ts", "+x");
  test.each([
    ["write_file", input, "folder"],
    [
      "edit_file",
      { path: input.path, oldString: "a", newString: "b" },
      "folder",
    ],
    ["multi_edit", { path: input.path, edits: [] }, "folder"],
    ["delete_file", { path: input.path }, "folder"],
    ["apply_patch", patched, "folder"],
    ["write_file", { ...input, path: "docs/adr/out" }, "file"],
  ])(
    "%s %p through a %s is refused, and nobody is asked",
    async (tool, call, kind) => {
      const elsewhere = await realpath(
        await mkdtemp(path.join(tmpdir(), "newcode-elsewhere-")),
      );
      try {
        const file = path.join(elsewhere, "a.ts");
        await Bun.write(file, "a");
        await symlink(
          kind === "file" ? file : elsewhere,
          path.join(workspace, "docs/adr/out"),
        );
        // Also where the user allows such writes.
        const { asked, check } = limited(DOCS, [
          { effect: "allow", tool: "write_file", match: "*" },
        ]);
        expect(await check(tool, call)).toStartWith("Not run.");
        expect(asked).toEqual([]);
        const anywhere = limited({ edit: ["**"] });
        expect(await anywhere.check(tool, call)).toStartWith("Not run.");
        expect(anywhere.asked).toEqual([]);
      } finally {
        await rm(elsewhere, { recursive: true, force: true });
      }
    },
  );
});

describe("the only commands it may run", () => {
  const LOG: AgentLimits = { bash: ["git log *", "git status"] };

  test.each(["git log", "git log --oneline -5", "git status && git log -1"])(
    "%s runs",
    async (command) => {
      expect(await limited(LOG).check("bash", { command })).toBe("runs");
    },
  );

  test.each([
    "git push",
    "git status --short",
    "git log -1; touch x",
    "git log -1 | tee x",
    "git log $(touch x)",
    "git log `touch x`",
    "env git log",
    "for f in a; do touch $f; done",
  ])("%s is refused, and nobody is asked", async (command) => {
    const { asked, check } = limited(LOG);
    expect(await check("bash", { command })).toContain("`git log *`");
    expect(asked).toEqual([]);
  });

  test("the git tools are the commands they stand for", async () => {
    const { check } = limited(LOG);
    expect(await check("git_commit", { message: "x" })).toStartWith("Not run.");
    expect(
      await check("git_push", { remote: "origin", branch: "main" }),
    ).toStartWith("Not run.");
  });

  test("an empty list is none at all", async () => {
    const { check } = limited({ bash: [], edit: [] });
    expect(await check("bash", { command: "ls" })).toContain("no commands");
    expect(await check("write_file", { path: "a", content: "" })).toContain(
      "no files",
    );
    expect(await check("read_file", { path: "a" })).toBe("runs");
  });
});

describe("the user's own rules", () => {
  const LIMITS: AgentLimits[] = [
    {},
    { edit: ["**"], bash: ["*"] },
    { edit: ["src/**", "src/a.ts"], bash: ["git push *", "git push"] },
  ];

  test.each(LIMITS)("a deny stays a deny under %p", async (limits) => {
    const { asked, check } = limited(limits, [
      { effect: "deny", tool: "write_file", match: "src/**" },
      { effect: "deny", tool: "bash", match: "git push *" },
    ]);
    for (const [tool, input] of [
      ["write_file", { path: "src/a.ts", content: "x" }],
      ["bash", { command: "git push" }],
    ] as const) {
      expect(await check(tool, input)).toContain(
        "your permission rules say so",
      );
    }
    expect(asked).toEqual([]);
  });

  test.each(LIMITS)("what is asked about is asked under %p", async (limits) => {
    const { asked, check } = limited(limits);
    expect(await check("bash", { command: "git push" })).toBe("runs");
    expect(asked).toHaveLength(1);
  });

  test("an allow doesn't get around a limit", async () => {
    const { check } = limited({ edit: ["docs/**"], bash: ["ls"] }, [
      { effect: "allow", tool: "write_file", match: "*" },
      { effect: "allow", tool: "bash", match: "*" },
    ]);
    expect(
      await check("write_file", { path: "src/a.ts", content: "x" }),
    ).toStartWith("Not run.");
    expect(await check("bash", { command: "touch x" })).toStartWith("Not run.");
  });
});
