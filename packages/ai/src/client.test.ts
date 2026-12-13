import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { ZodError } from "zod";
import { createRunTool } from "./client";

// Characterization tests for the CLI-side tool runtime: they pin today's
// behaviour so later refactors (edit engine, permissions, checkpoints) can't
// change it silently. Every case runs against a real temporary workspace.

let workspace: string;
let outside: string;

beforeEach(async () => {
  const sandbox = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-")),
  );
  workspace = path.join(sandbox, "repo");
  outside = path.join(sandbox, "outside.txt");
  await mkdir(workspace);
  await writeFile(outside, "top secret", "utf8");
});

afterEach(async () => {
  await rm(path.dirname(workspace), { recursive: true, force: true });
});

function buildMode() {
  return createRunTool({ workspaceRoot: workspace, mode: "build" });
}

function planMode() {
  return createRunTool({ workspaceRoot: workspace, mode: "plan" });
}

async function readWorkspaceFile(relativePath: string) {
  return readFile(path.join(workspace, relativePath), "utf8");
}

async function writeWorkspaceFile(relativePath: string, content: string) {
  await writeFile(path.join(workspace, relativePath), content, "utf8");
}

async function expectMissing(relativePath: string) {
  await expect(readWorkspaceFile(relativePath)).rejects.toThrow("ENOENT");
}

describe("read_file", () => {
  test("returns a small file whole and untruncated", async () => {
    await writeWorkspaceFile("notes.txt", "a\nb\nc");

    const output = await buildMode()("read_file", { path: "notes.txt" });

    expect(output).toEqual({
      content: "a\nb\nc",
      totalLines: 3,
      truncated: false,
    });
  });

  test("returns the requested offset/limit window and marks it truncated", async () => {
    await writeWorkspaceFile("notes.txt", "a\nb\nc\nd\ne");

    const output = await buildMode()("read_file", {
      path: "notes.txt",
      offset: 2,
      limit: 2,
    });

    expect(output).toEqual({ content: "c\nd", totalLines: 5, truncated: true });
  });

  test("caps returned content at 6 KB", async () => {
    await writeWorkspaceFile("big.txt", "x".repeat(10_000));

    const output = await buildMode()("read_file", { path: "big.txt" });

    expect(output.content).toHaveLength(6 * 1024);
    expect(output.truncated).toBe(true);
  });
});

describe("write_file", () => {
  test("creates parent directories and reports UTF-8 bytes written", async () => {
    const output = await buildMode()("write_file", {
      path: "deep/nested/hello.txt",
      content: "héllo",
    });

    expect(output).toEqual({ bytesWritten: 6 });
    expect(await readWorkspaceFile("deep/nested/hello.txt")).toBe("héllo");
  });
});

describe("edit_file", () => {
  test("replaces a unique match", async () => {
    await writeWorkspaceFile("a.ts", "const x = 1;\nconst y = 2;\n");

    const output = await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "const y = 2;",
      newString: "const y = 3;",
    });

    expect(output).toEqual({ replacements: 1 });
    expect(await readWorkspaceFile("a.ts")).toBe(
      "const x = 1;\nconst y = 3;\n",
    );
  });

  test("refuses an ambiguous match and leaves the file untouched", async () => {
    const original = "foo();\nfoo();\n";
    await writeWorkspaceFile("a.ts", original);

    const attempt = buildMode()("edit_file", {
      path: "a.ts",
      oldString: "foo();",
      newString: "bar();",
    });

    await expect(attempt).rejects.toThrow(
      "oldString matches 2 locations in a.ts; pass replaceAll: true or supply a unique oldString",
    );
    expect(await readWorkspaceFile("a.ts")).toBe(original);
  });

  test("replaces every match when replaceAll is set", async () => {
    await writeWorkspaceFile("a.ts", "foo();\nfoo();\nfoo();\n");

    const output = await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "foo();",
      newString: "bar();",
      replaceAll: true,
    });

    expect(output).toEqual({ replacements: 3 });
    expect(await readWorkspaceFile("a.ts")).toBe("bar();\nbar();\nbar();\n");
  });

  test("fails when oldString is not in the file", async () => {
    await writeWorkspaceFile("a.ts", "hello\n");

    const attempt = buildMode()("edit_file", {
      path: "a.ts",
      oldString: "goodbye",
      newString: "hi",
    });

    await expect(attempt).rejects.toThrow("oldString not found in a.ts");
  });

  test("inserts newString as it is, special replacement patterns included", async () => {
    await writeWorkspaceFile("a.ts", "const price = OLD;\n");

    await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "OLD",
      newString: '`$${amount}` + "$&"',
    });

    expect(await readWorkspaceFile("a.ts")).toBe(
      'const price = `$${amount}` + "$&";\n',
    );
  });
});

describe("writes to the same file at the same time", () => {
  const LINES = Array.from({ length: 10 }, (_, index) => `line ${index};`);

  /** Edits every line at once; `pathFor` names the file for each edit. */
  async function editEveryLine(pathFor: (index: number) => string) {
    const runTool = buildMode();
    await Promise.all(
      LINES.map((line, index) =>
        runTool("edit_file", {
          path: pathFor(index),
          oldString: line,
          // Longer each time, so overlapping writes also differ in length.
          newString: `edited ${index}${"!".repeat(index * 50)};`,
        }),
      ),
    );
  }

  function expectEveryLineEdited(content: string) {
    expect(content.split("\n").map((line) => line.replace(/!*;$/, ""))).toEqual(
      LINES.map((_, index) => `edited ${index}`),
    );
  }

  test("edits all land, none lost or torn", async () => {
    await writeWorkspaceFile("a.ts", LINES.join("\n"));

    await editEveryLine(() => "a.ts");

    expectEveryLineEdited(await readWorkspaceFile("a.ts"));
  });

  test("edits all land when a link gives the file a second name", async () => {
    await writeWorkspaceFile("a.ts", LINES.join("\n"));
    await symlink("a.ts", path.join(workspace, "link.ts"));

    await editEveryLine((index) => (index % 2 === 0 ? "a.ts" : "link.ts"));

    expectEveryLineEdited(await readWorkspaceFile("a.ts"));
  });

  test("a delete waits for the edit before it, so the file stays gone", async () => {
    await writeWorkspaceFile("a.ts", "one");
    const runTool = buildMode();

    await Promise.all([
      runTool("edit_file", {
        path: "a.ts",
        oldString: "one",
        newString: "two",
      }),
      runTool("delete_file", { path: "a.ts" }),
    ]);

    await expectMissing("a.ts");
  });

  test("a failed edit doesn't hold up the next one", async () => {
    await writeWorkspaceFile("a.ts", "one");
    const runTool = buildMode();

    const [failed, landed] = await Promise.allSettled([
      runTool("edit_file", {
        path: "a.ts",
        oldString: "missing",
        newString: "x",
      }),
      runTool("edit_file", {
        path: "a.ts",
        oldString: "one",
        newString: "two",
      }),
    ]);

    expect([failed.status, landed.status]).toEqual(["rejected", "fulfilled"]);
    expect(await readWorkspaceFile("a.ts")).toBe("two");
  });
});

describe("replacing a file", () => {
  // Writing into the same file instead would change it under the reader, who
  // could get some of each.
  test.each([
    { name: "write_file", input: { content: "new content" } },
    { name: "edit_file", input: { oldString: "old", newString: "new" } },
  ])(
    "$name leaves a reader in mid-file with the old one, whole",
    async ({ name, input }) => {
      await writeWorkspaceFile("a.txt", "old content");
      const reader = await open(path.join(workspace, "a.txt"));

      try {
        await buildMode()(name, { path: "a.txt", ...input });

        expect(await reader.readFile("utf8")).toBe("old content");
        expect(await readWorkspaceFile("a.txt")).toBe("new content");
      } finally {
        await reader.close();
      }
    },
  );

  test("keeps its permissions and leaves nothing else behind", async () => {
    await writeWorkspaceFile("run.sh", "echo one");
    await chmod(path.join(workspace, "run.sh"), 0o755);

    await buildMode()("edit_file", {
      path: "run.sh",
      oldString: "one",
      newString: "two",
    });
    await buildMode()("write_file", { path: "run.sh", content: "echo three" });

    const { mode } = await stat(path.join(workspace, "run.sh"));
    expect(mode & 0o777).toBe(0o755);
    expect(await readdir(workspace)).toEqual(["run.sh"]);
  });

  test("writes through a link instead of replacing it", async () => {
    await writeWorkspaceFile("real.txt", "one");
    await symlink("real.txt", path.join(workspace, "link.txt"));

    await buildMode()("write_file", { path: "link.txt", content: "two" });

    expect(await readWorkspaceFile("real.txt")).toBe("two");
    expect(await realpath(path.join(workspace, "link.txt"))).toBe(
      path.join(workspace, "real.txt"),
    );
  });

  test("cleans up after a write that fails", async () => {
    await mkdir(path.join(workspace, "src"));

    const attempt = buildMode()("write_file", { path: "src", content: "x" });

    await expect(attempt).rejects.toThrow();
    expect(await readdir(workspace)).toEqual(["src"]);
  });

  test("leaves the file as it was when the new one can't be written", async () => {
    await mkdir(path.join(workspace, "locked"));
    await writeWorkspaceFile("locked/a.txt", "one");
    await chmod(path.join(workspace, "locked"), 0o555);

    const attempt = buildMode()("write_file", {
      path: "locked/a.txt",
      content: "two",
    });

    await expect(attempt).rejects.toThrow("EACCES");
    await chmod(path.join(workspace, "locked"), 0o755);
    expect(await readWorkspaceFile("locked/a.txt")).toBe("one");
    expect(await readdir(path.join(workspace, "locked"))).toEqual(["a.txt"]);
  });
});

describe("delete_file", () => {
  test("deletes a file", async () => {
    await writeWorkspaceFile("gone.txt", "bye");

    const output = await buildMode()("delete_file", { path: "gone.txt" });

    expect(output).toEqual({ deleted: true });
    await expectMissing("gone.txt");
  });

  test("refuses to delete a directory", async () => {
    await mkdir(path.join(workspace, "src"));

    const attempt = buildMode()("delete_file", { path: "src" });

    await expect(attempt).rejects.toThrow(
      "delete_file only removes files; src is a directory",
    );
  });
});

describe("bash", () => {
  test("runs in the workspace and reports stdout and exit code", async () => {
    const output = await buildMode()("bash", { command: "pwd && exit 3" });

    expect(output).toEqual({
      stdout: `${workspace}\n`,
      stderr: "",
      exitCode: 3,
      truncated: false,
      timedOut: false,
    });
  });
});

describe("git_status", () => {
  test("names the branch of a repository without commits", async () => {
    const init = Bun.spawn(["git", "init", "-q", "-b", "main"], {
      cwd: workspace,
      env: withoutGitEnv(),
    });
    expect(await init.exited).toBe(0);
    await writeWorkspaceFile("a.txt", "a");

    const output = await buildMode()("git_status", {});

    expect(output).toMatchObject({
      branch: "main",
      clean: false,
      untracked: ["a.txt"],
    });
  });
});

describe("workspace sandbox", () => {
  test("rejects a relative path that escapes the workspace", async () => {
    const attempt = buildMode()("read_file", { path: "../outside.txt" });

    await expect(attempt).rejects.toThrow(
      "Path escapes workspace: ../outside.txt",
    );
  });

  test("rejects an absolute path outside the workspace", async () => {
    const attempt = buildMode()("write_file", {
      path: outside,
      content: "pwned",
    });

    await expect(attempt).rejects.toThrow("Path escapes workspace");
    expect(await readFile(outside, "utf8")).toBe("top secret");
  });
});

describe("modes", () => {
  test("plan mode refuses write_file and creates nothing", async () => {
    const attempt = planMode()("write_file", { path: "new.txt", content: "x" });

    await expect(attempt).rejects.toThrow(
      "Tool write_file is not available in plan mode",
    );
    await expectMissing("new.txt");
  });

  test("plan mode refuses bash", async () => {
    const attempt = planMode()("bash", { command: "touch created.txt" });

    await expect(attempt).rejects.toThrow(
      "Tool bash is not available in plan mode",
    );
    await expectMissing("created.txt");
  });

  test("plan mode refuses edit_file and leaves the file untouched", async () => {
    await writeWorkspaceFile("a.ts", "const x = 1;\n");

    const attempt = planMode()("edit_file", {
      path: "a.ts",
      oldString: "1",
      newString: "2",
    });

    await expect(attempt).rejects.toThrow(
      "Tool edit_file is not available in plan mode",
    );
    expect(await readWorkspaceFile("a.ts")).toBe("const x = 1;\n");
  });

  test("plan mode refuses delete_file and keeps the file", async () => {
    await writeWorkspaceFile("keep.txt", "still here");

    const attempt = planMode()("delete_file", { path: "keep.txt" });

    await expect(attempt).rejects.toThrow(
      "Tool delete_file is not available in plan mode",
    );
    expect(await readWorkspaceFile("keep.txt")).toBe("still here");
  });

  test("plan mode still allows read_file", async () => {
    await writeWorkspaceFile("notes.txt", "readable");

    const output = await planMode()("read_file", { path: "notes.txt" });

    expect(output.content).toBe("readable");
  });
});

describe("input handling", () => {
  test("rejects an unknown tool name", async () => {
    await expect(buildMode()("format_disk", {})).rejects.toThrow(
      "Unknown tool: format_disk",
    );
  });

  test("rejects input that fails the tool's schema", async () => {
    await writeWorkspaceFile("a.ts", "x");

    const attempt = buildMode()("edit_file", { path: "a.ts", newString: "y" });

    await expect(attempt).rejects.toBeInstanceOf(ZodError);
    expect(await readWorkspaceFile("a.ts")).toBe("x");
  });
});
