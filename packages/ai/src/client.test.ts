import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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

describe("read_file", () => {
  test("returns a small file whole and untruncated", async () => {
    await writeFile(path.join(workspace, "notes.txt"), "a\nb\nc", "utf8");

    const output = await buildMode()("read_file", { path: "notes.txt" });

    expect(output).toEqual({
      content: "a\nb\nc",
      totalLines: 3,
      truncated: false,
    });
  });

  test("returns the requested offset/limit window and marks it truncated", async () => {
    await writeFile(path.join(workspace, "notes.txt"), "a\nb\nc\nd\ne", "utf8");

    const output = await buildMode()("read_file", {
      path: "notes.txt",
      offset: 2,
      limit: 2,
    });

    expect(output).toEqual({ content: "c\nd", totalLines: 5, truncated: true });
  });

  test("caps returned content at 6 KB", async () => {
    await writeFile(
      path.join(workspace, "big.txt"),
      "x".repeat(10_000),
      "utf8",
    );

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
    await writeFile(
      path.join(workspace, "a.ts"),
      "const x = 1;\nconst y = 2;\n",
      "utf8",
    );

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
    await writeFile(path.join(workspace, "a.ts"), original, "utf8");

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
    await writeFile(
      path.join(workspace, "a.ts"),
      "foo();\nfoo();\nfoo();\n",
      "utf8",
    );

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
    await writeFile(path.join(workspace, "a.ts"), "hello\n", "utf8");

    const attempt = buildMode()("edit_file", {
      path: "a.ts",
      oldString: "goodbye",
      newString: "hi",
    });

    await expect(attempt).rejects.toThrow("oldString not found in a.ts");
  });
});

describe("delete_file", () => {
  test("deletes a file", async () => {
    await writeFile(path.join(workspace, "gone.txt"), "bye", "utf8");

    const output = await buildMode()("delete_file", { path: "gone.txt" });

    expect(output).toEqual({ deleted: true });
    await expect(readWorkspaceFile("gone.txt")).rejects.toThrow();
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
    await expect(readWorkspaceFile("new.txt")).rejects.toThrow();
  });

  test("plan mode refuses bash", async () => {
    const attempt = planMode()("bash", { command: "touch created.txt" });

    await expect(attempt).rejects.toThrow(
      "Tool bash is not available in plan mode",
    );
    await expect(readWorkspaceFile("created.txt")).rejects.toThrow();
  });

  test("plan mode still allows read_file", async () => {
    await writeFile(path.join(workspace, "notes.txt"), "readable", "utf8");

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
    await writeFile(path.join(workspace, "a.ts"), "x", "utf8");

    const attempt = buildMode()("edit_file", { path: "a.ts", newString: "y" });

    await expect(attempt).rejects.toThrow();
    expect(await readWorkspaceFile("a.ts")).toBe("x");
  });
});
