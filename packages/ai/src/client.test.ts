import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  chown,
  link,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import type { UIMessage } from "ai";
import { ZodError } from "zod";
import {
  createCallSchedule,
  createFileReads,
  createOnToolCall,
  createRunTool,
  type FileReads,
} from "./client";
import type { TaskOutput } from "./tools/specs";
import type { RunTask } from "./tools/task";

// Characterization tests for the CLI-side tool runtime: they pin today's
// behaviour so later refactors (edit engine, permissions, checkpoints) can't
// change it silently. Every case runs against a real temporary workspace.

let workspace: string;
let outside: string;
/** What the model has seen this Session: one per test. */
let reads: FileReads;

beforeEach(async () => {
  const sandbox = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-")),
  );
  workspace = path.join(sandbox, "repo");
  outside = path.join(sandbox, "outside.txt");
  await mkdir(workspace);
  await writeFile(outside, "top secret", "utf8");
  reads = createFileReads();
});

afterEach(async () => {
  await rm(path.dirname(workspace), { recursive: true, force: true });
});

function buildMode() {
  return createRunTool({
    workspaceRoot: workspace,
    mode: "build",
    sandbox: { isOn: false, reason: "tests" },
    reads,
  });
}

function planMode() {
  return createRunTool({
    workspaceRoot: workspace,
    mode: "plan",
    sandbox: { isOn: false, reason: "tests" },
    reads,
  });
}

async function readWorkspaceFile(relativePath: string) {
  return readFile(path.join(workspace, relativePath), "utf8");
}

async function writeWorkspaceFile(relativePath: string, content: string) {
  await writeFile(path.join(workspace, relativePath), content, "utf8");
}

/** The model reads the file, as it must before editing it. */
async function seen(relativePath: string) {
  await buildMode()("read_file", { path: relativePath });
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
      startLine: 1,
    });
  });

  test("returns the requested offset/limit window and marks it truncated", async () => {
    await writeWorkspaceFile("notes.txt", "a\nb\nc\nd\ne");

    const output = await buildMode()("read_file", {
      path: "notes.txt",
      offset: 2,
      limit: 2,
    });

    expect(output).toEqual({
      content: "c\nd",
      totalLines: 5,
      truncated: true,
      startLine: 3,
    });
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

    expect(output).toEqual({
      bytesWritten: 6,
      created: true,
      change: {
        diff: "--- /dev/null\n+++ deep/nested/hello.txt\n@@ -0,0 +1 @@\n+héllo\n",
        linesAdded: 1,
        linesRemoved: 0,
        totalLines: 1,
        diffTruncated: false,
      },
    });
    expect(await readWorkspaceFile("deep/nested/hello.txt")).toBe("héllo");
  });
});

describe("write_file over a file that exists", () => {
  test("is refused before a read, and the file kept", async () => {
    await writeWorkspaceFile("a.ts", "user's work\n");

    await expect(
      buildMode()("write_file", { path: "a.ts", content: "new\n" }),
    ).rejects.toThrow("You hadn't read a.ts yet. Nothing was changed.");
    expect(await readWorkspaceFile("a.ts")).toBe("user's work\n");
  });

  test("is refused when the file changed since the read", async () => {
    await writeWorkspaceFile("a.ts", "one\n");
    await seen("a.ts");
    await writeWorkspaceFile("a.ts", "one\nthe user's line\n");

    await expect(
      buildMode()("write_file", { path: "a.ts", content: "two\n" }),
    ).rejects.toThrow("a.ts changed since you last read it");
    expect(await readWorkspaceFile("a.ts")).toBe("one\nthe user's line\n");
  });

  test("replaces it after a read, and again after its own write", async () => {
    await writeWorkspaceFile("a.ts", "one\n");
    await seen("a.ts");

    await buildMode()("write_file", { path: "a.ts", content: "two\n" });
    await buildMode()("write_file", { path: "a.ts", content: "three\n" });

    expect(await readWorkspaceFile("a.ts")).toBe("three\n");
  });
});

describe("edit_file", () => {
  test("replaces a unique match and returns its diff", async () => {
    await writeWorkspaceFile("a.ts", "const x = 1;\nconst y = 2;\n");
    await seen("a.ts");

    const output = await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "const y = 2;",
      newString: "const y = 3;",
    });

    expect(output).toEqual({
      replacements: 1,
      matchedBy: ["exact"],
      change: {
        diff: [
          "--- a.ts",
          "+++ a.ts",
          "@@ -1,2 +1,2 @@",
          " const x = 1;",
          "-const y = 2;",
          "+const y = 3;",
          "",
        ].join("\n"),
        linesAdded: 1,
        linesRemoved: 1,
        totalLines: 2,
        diffTruncated: false,
      },
    });
    expect(await readWorkspaceFile("a.ts")).toBe(
      "const x = 1;\nconst y = 3;\n",
    );
  });

  test("refuses an ambiguous match and leaves the file untouched", async () => {
    const original = "foo();\nfoo();\n";
    await writeWorkspaceFile("a.ts", original);
    await seen("a.ts");

    const attempt = buildMode()("edit_file", {
      path: "a.ts",
      oldString: "foo();",
      newString: "bar();",
    });

    await expect(attempt).rejects.toThrow(
      "oldString matches 2 places in a.ts, at lines 1 and 2. Add the lines around the one you mean, or pass replaceAll: true to change them all.",
    );
    expect(await readWorkspaceFile("a.ts")).toBe(original);
  });

  test("replaces every match when replaceAll is set", async () => {
    await writeWorkspaceFile("a.ts", "foo();\nfoo();\nfoo();\n");
    await seen("a.ts");

    const output = await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "foo();",
      newString: "bar();",
      replaceAll: true,
    });

    expect(output).toMatchObject({ replacements: 3 });
    expect(await readWorkspaceFile("a.ts")).toBe("bar();\nbar();\nbar();\n");
  });

  test("fails when oldString is not in the file", async () => {
    await writeWorkspaceFile("a.ts", "hello\n");
    await seen("a.ts");

    const attempt = buildMode()("edit_file", {
      path: "a.ts",
      oldString: "goodbye",
      newString: "hi",
    });

    await expect(attempt).rejects.toThrow("oldString not found in a.ts");
  });

  test("inserts newString as it is, special replacement patterns included", async () => {
    await writeWorkspaceFile("a.ts", "const price = OLD;\n");
    await seen("a.ts");

    await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "OLD",
      newString: '`$${amount}` + "$&"',
    });

    expect(await readWorkspaceFile("a.ts")).toBe(
      'const price = `$${amount}` + "$&";\n',
    );
  });

  test("refuses a file the model hasn't read", async () => {
    await writeWorkspaceFile("a.ts", "one\n");

    const attempt = buildMode()("edit_file", {
      path: "a.ts",
      oldString: "one",
      newString: "two",
    });

    await expect(attempt).rejects.toThrow(
      "You hadn't read a.ts yet. Nothing was changed.",
    );
    expect(await readWorkspaceFile("a.ts")).toBe("one\n");
  });

  test("refuses a file changed since the model read it, so the change stays", async () => {
    await writeWorkspaceFile("a.ts", "one\n");
    await seen("a.ts");
    // The user saves the file in their editor.
    await writeWorkspaceFile("a.ts", "one\nuser's line\n");

    const attempt = buildMode()("edit_file", {
      path: "a.ts",
      oldString: "one",
      newString: "two",
    });

    await expect(attempt).rejects.toThrow(
      "a.ts changed since you last read it, perhaps by the user. Nothing was changed.",
    );
    expect(await readWorkspaceFile("a.ts")).toBe("one\nuser's line\n");
  });

  test("the model's own edits and writes count as read, across modes", async () => {
    await buildMode()("write_file", { path: "a.ts", content: "one\n" });
    await planMode()("read_file", { path: "a.ts" });
    await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "one",
      newString: "two",
    });

    await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "two",
      newString: "three",
    });

    expect(await readWorkspaceFile("a.ts")).toBe("three\n");
  });

  test("a file read only in part counts as read", async () => {
    await writeWorkspaceFile("a.ts", "a\nb\nc\nd\n");
    await buildMode()("read_file", { path: "a.ts", offset: 0, limit: 1 });

    await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "d",
      newString: "D",
    });

    expect(await readWorkspaceFile("a.ts")).toBe("a\nb\nc\nD\n");
  });

  test("tolerates whitespace the model got wrong, and says so", async () => {
    await writeWorkspaceFile("a.ts", "\tif (a) {  \n\t\trun();\n\t}\n");
    await seen("a.ts");

    const output = await buildMode()("edit_file", {
      path: "a.ts",
      oldString: "    if (a) {\n        run();",
      newString: "    if (a) {\n        run();\n        stop();",
    });

    expect(output).toMatchObject({ matchedBy: ["indentation-flexible"] });
    expect(await readWorkspaceFile("a.ts")).toBe(
      "\tif (a) {  \n\t\trun();\n\t\tstop();\n\t}\n",
    );
  });
});

describe("multi_edit", () => {
  // Seen in evals: GPT-6 Luna put a test file's edits into one multi_edit.
  test("an edit meant for another file is told to go in a call of its own", async () => {
    await writeWorkspaceFile("a.ts", "export const a = 1;\n");
    await writeWorkspaceFile("a.test.ts", 'import { a } from "./a";\n');
    await seen("a.ts");

    await expect(
      buildMode()("multi_edit", {
        path: "a.ts",
        edits: [
          {
            oldString: "export const a = 1;",
            newString: "export const a = 2;",
          },
          {
            oldString: 'import { a } from "./a";',
            newString: 'import { a, b } from "./a";',
          },
        ],
      }),
    ).rejects.toThrow(
      "multi_edit changes one file: give an edit for another file a call of its own.",
    );
    expect(await readWorkspaceFile("a.ts")).toBe("export const a = 1;\n");
  });

  test("makes every edit in order", async () => {
    await writeWorkspaceFile("a.ts", "let a = 1;\nlet b = 2;\n");
    await seen("a.ts");

    const output = await buildMode()("multi_edit", {
      path: "a.ts",
      edits: [
        { oldString: "let a = 1;", newString: "let a = 10;" },
        { oldString: "let b = 2;", newString: "let b = a;" },
      ],
    });

    expect(output).toMatchObject({ replacements: 2 });
    expect(await readWorkspaceFile("a.ts")).toBe("let a = 10;\nlet b = a;\n");
  });

  test("makes none when one fails, and says which", async () => {
    await writeWorkspaceFile("a.ts", "let a = 1;\n");
    await seen("a.ts");

    const attempt = buildMode()("multi_edit", {
      path: "a.ts",
      edits: [
        { oldString: "let a = 1;", newString: "let a = 10;" },
        { oldString: "let zebra = 2;", newString: "x" },
      ],
    });

    await expect(attempt).rejects.toThrow(
      "oldString not found in a.ts (edit 2 of 2; no edit was made)",
    );
    expect(await readWorkspaceFile("a.ts")).toBe("let a = 1;\n");
  });
});

describe("apply_patch", () => {
  const patch = (...lines: string[]) =>
    ["*** Begin Patch", ...lines, "*** End Patch"].join("\n");

  test("adds, updates, moves and deletes files", async () => {
    await writeWorkspaceFile("keep.py", "def a():\n    return 1\n");
    await writeWorkspaceFile("old.py", "x = 1\n");
    await writeWorkspaceFile("gone.py", "y\n");
    for (const file of ["keep.py", "old.py", "gone.py"]) {
      await seen(file);
    }

    const output = await buildMode()("apply_patch", {
      patch: patch(
        "*** Add File: pkg/new.py",
        "+print('hi')",
        "*** Update File: keep.py",
        "@@ def a():",
        "-    return 1",
        "+    return 2",
        "*** Update File: old.py",
        "*** Move to: pkg/moved.py",
        "-x = 1",
        "+x = 2",
        "*** Delete File: gone.py",
      ),
    });

    expect(await readWorkspaceFile("pkg/new.py")).toBe("print('hi')\n");
    expect(await readWorkspaceFile("keep.py")).toBe("def a():\n    return 2\n");
    expect(await readWorkspaceFile("pkg/moved.py")).toBe("x = 2\n");
    await expectMissing("old.py");
    await expectMissing("gone.py");
    expect(
      output.files.map(({ path, action, from }) => ({ path, action, from })),
    ).toEqual([
      { path: "pkg/new.py", action: "added", from: undefined },
      { path: "keep.py", action: "updated", from: undefined },
      { path: "pkg/moved.py", action: "moved", from: "old.py" },
      { path: "gone.py", action: "deleted", from: undefined },
    ]);
  });

  test("changes nothing when one file's change doesn't apply", async () => {
    await writeWorkspaceFile("a.py", "a = 1\n");
    await writeWorkspaceFile("b.py", "b = 1\n");
    await seen("a.py");
    await seen("b.py");

    const attempt = buildMode()("apply_patch", {
      patch: patch(
        "*** Update File: a.py",
        "-a = 1",
        "+a = 2",
        "*** Update File: b.py",
        "-zebra = 1",
        "+b = 2",
      ),
    });

    await expect(attempt).rejects.toThrow(
      "The patch doesn't apply: the lines of change 1 aren't in b.py",
    );
    expect(await readWorkspaceFile("a.py")).toBe("a = 1\n");
  });

  test("refuses to update a file the model hasn't read", async () => {
    await writeWorkspaceFile("a.py", "a = 1\n");

    const attempt = buildMode()("apply_patch", {
      patch: patch("*** Update File: a.py", "-a = 1", "+a = 2"),
    });

    await expect(attempt).rejects.toThrow("You hadn't read a.py yet.");
  });

  test("refuses to add a file that exists", async () => {
    await writeWorkspaceFile("a.py", "mine\n");

    const attempt = buildMode()("apply_patch", {
      patch: patch("*** Add File: a.py", "+theirs"),
    });

    await expect(attempt).rejects.toThrow("a.py already exists");
    expect(await readWorkspaceFile("a.py")).toBe("mine\n");
  });

  test("refuses a path outside the workspace", async () => {
    const attempt = buildMode()("apply_patch", {
      patch: patch("*** Add File: ../outside-new.txt", "+x"),
    });

    await expect(attempt).rejects.toThrow();
    await expect(
      readFile(path.join(path.dirname(workspace), "outside-new.txt")),
    ).rejects.toThrow("ENOENT");
  });

  test("says where a patch can't be read", async () => {
    const attempt = buildMode()("apply_patch", {
      patch: "*** Begin Patch\nnope",
    });

    await expect(attempt).rejects.toThrow("The patch can't be read: line 2:");
  });
});

const LINES = Array.from({ length: 10 }, (_, index) => `line ${index};`);

/** Edits every line at once; `pathFor` names the file for each edit. */
async function editEveryLine(pathFor: (index: number) => string) {
  const runTool = buildMode();
  for (const file of new Set(LINES.map((_, index) => pathFor(index)))) {
    await seen(file);
  }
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

describe("writes to the same file at the same time", () => {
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
    await seen("a.ts");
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
    await seen("a.ts");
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
      await seen("a.txt");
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

  /** The ways to turn `one` into `two` in a file. */
  const CHANGES = [
    { name: "write_file", input: { content: "echo two" } },
    { name: "edit_file", input: { oldString: "one", newString: "two" } },
  ];

  test.each(CHANGES)(
    "$name keeps a script executable and leaves nothing else behind",
    async ({ name, input }) => {
      await writeWorkspaceFile("run.sh", "echo one");
      await chmod(path.join(workspace, "run.sh"), 0o755);
      await seen("run.sh");

      await buildMode()(name, { path: "run.sh", ...input });

      const { mode } = await stat(path.join(workspace, "run.sh"));
      expect(mode & 0o777).toBe(0o755);
      expect(await buildMode()("bash", { command: "./run.sh" })).toMatchObject({
        stdout: "two\n",
      });
      expect(await readdir(workspace)).toEqual(["run.sh"]);
    },
  );

  test.each(CHANGES)(
    "$name writes through a link to the file it names",
    async ({ name, input }) => {
      await mkdir(path.join(workspace, "bin"));
      await writeWorkspaceFile("run.sh", "echo one");
      await symlink("../run.sh", path.join(workspace, "bin/run"));
      await seen("bin/run");

      await buildMode()(name, { path: "bin/run", ...input });

      expect(await readWorkspaceFile("run.sh")).toBe("echo two");
      expect(await readlink(path.join(workspace, "bin/run"))).toBe("../run.sh");
      expect(await readdir(path.join(workspace, "bin"))).toEqual(["run"]);
    },
  );

  // On purpose: package managers hard-link a project's files to a store that
  // other projects share, and a change here must not reach them.
  test.each(CHANGES)(
    "$name changes one name of a hard-linked file, not the others",
    async ({ name, input }) => {
      await writeWorkspaceFile("a.sh", "echo one");
      await link(path.join(workspace, "a.sh"), path.join(workspace, "b.sh"));
      await seen("a.sh");

      await buildMode()(name, { path: "a.sh", ...input });

      expect(await readWorkspaceFile("a.sh")).toBe("echo two");
      expect(await readWorkspaceFile("b.sh")).toBe("echo one");
    },
  );

  const otherGroup = process
    .getgroups?.()
    .find((group) => group !== process.getgid?.() && group !== 0);

  test.skipIf(otherGroup === undefined)("keeps the file's group", async () => {
    if (otherGroup === undefined) {
      return;
    }
    const file = path.join(workspace, "a.txt");
    await writeWorkspaceFile("a.txt", "one");
    await chown(file, (await stat(file)).uid, otherGroup);
    await seen("a.txt");

    await buildMode()("write_file", { path: "a.txt", content: "two" });

    expect((await stat(file)).gid).toBe(otherGroup);
  });

  test.each(CHANGES)(
    "$name refuses a read-only file",
    async ({ name, input }) => {
      await writeWorkspaceFile("a.sh", "echo one");
      await chmod(path.join(workspace, "a.sh"), 0o444);
      await seen("a.sh");

      const attempt = buildMode()(name, { path: "a.sh", ...input });

      await expect(attempt).rejects.toThrow("EACCES");
      expect(await readWorkspaceFile("a.sh")).toBe("echo one");
    },
  );

  test("cleans up after a write that fails", async () => {
    await mkdir(path.join(workspace, "src"));

    const attempt = buildMode()("write_file", { path: "src", content: "x" });

    await expect(attempt).rejects.toThrow();
    expect(await readdir(workspace)).toEqual(["src"]);
  });

  describe("in a read-only folder", () => {
    const folder = () => path.join(workspace, "locked");

    beforeEach(async () => {
      await mkdir(folder());
      await writeWorkspaceFile("locked/a.sh", "echo one");
      await chmod(folder(), 0o555);
    });
    afterEach(() => chmod(folder(), 0o755));

    test.each(CHANGES)(
      "$name writes the file in place",
      async ({ name, input }) => {
        await seen("locked/a.sh");
        await buildMode()(name, { path: "locked/a.sh", ...input });

        expect(await readWorkspaceFile("locked/a.sh")).toBe("echo two");
        expect(await readdir(folder())).toEqual(["a.sh"]);
      },
    );

    test("edits at the same time still all land", async () => {
      await writeWorkspaceFile("locked/a.sh", LINES.join("\n"));

      await editEveryLine(() => "locked/a.sh");

      expectEveryLineEdited(await readWorkspaceFile("locked/a.sh"));
    });

    test("a new file is refused", async () => {
      const attempt = buildMode()("write_file", {
        path: "locked/new.sh",
        content: "x",
      });

      await expect(attempt).rejects.toThrow("EACCES");
      expect(await readdir(folder())).toEqual(["a.sh"]);
    });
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

describe("todo_write and question", () => {
  test("todo_write counts the list for the model and changes no file", async () => {
    const output = await planMode()("todo_write", {
      todos: [
        { content: "Read the routes", status: "done" },
        { content: "Add the fork route", status: "in_progress" },
        { content: "Test it", status: "pending" },
      ],
    });

    expect(output).toEqual({
      total: 3,
      done: 1,
      inProgress: "Add the fork route",
    });
    expect(await readdir(workspace)).toEqual([]);
  });

  test("task starts a subagent, and passes on how it ended", async () => {
    const input = { agent: "explore", description: "Look", prompt: "Find it" };
    const ended: TaskOutput = {
      agent: "explore",
      outcome: "completed",
      text: "src/a.ts:1",
      cut: false,
      sessionId: "child",
    };
    const started: unknown[] = [];
    const runTool = createRunTool({
      workspaceRoot: workspace,
      mode: "plan",
      sandbox: { isOn: false, reason: "tests" },
      reads,
      runTask: async (task) => {
        started.push(task);
        return ended;
      },
    });

    expect(await runTool("task", input)).toEqual(ended);
    expect(started).toEqual([input]);
    await expect(planMode()("task", input)).rejects.toThrow(
      "Subagents can't run here",
    );
  });

  test("question asks the user, and passes their answer on", async () => {
    const asked: unknown[] = [];
    const runTool = createRunTool({
      workspaceRoot: workspace,
      mode: "plan",
      sandbox: { isOn: false, reason: "tests" },
      reads,
      askUser: async (question) => {
        asked.push(question);
        return { answer: "Postgres", custom: false };
      },
    });
    const input = {
      question: "Which database?",
      options: [{ label: "Postgres" }, { label: "SQLite" }],
    };

    expect(await runTool("question", input)).toEqual({
      answer: "Postgres",
      custom: false,
    });
    expect(asked).toEqual([input]);
  });

  test("with no one to ask, question tells the model to decide", async () => {
    await expect(
      buildMode()("question", {
        question: "Which database?",
        options: [{ label: "Postgres" }, { label: "SQLite" }],
      }),
    ).rejects.toThrow("Decide yourself");
  });

  test("a question needs at least two options", async () => {
    await expect(
      buildMode()("question", {
        question: "Which database?",
        options: [{ label: "Postgres" }],
      }),
    ).rejects.toBeInstanceOf(ZodError);
  });
});

describe("list_directory", () => {
  test("names a link to a folder, and doesn't go round in a circle of them", async () => {
    await mkdir(path.join(workspace, "a", "b"), { recursive: true });
    await writeWorkspaceFile("a/b/fruit.txt", "kiwi");
    await symlink("..", path.join(workspace, "a", "b", "up"));

    const output = await buildMode()("list_directory", {
      path: ".",
      recursive: true,
    });

    expect(output).toEqual({
      entries: expect.arrayContaining([
        { name: "a", type: "directory" },
        { name: "a/b", type: "directory" },
        { name: "a/b/fruit.txt", type: "file", size: 4 },
        { name: "a/b/up", type: "symlink" },
      ]),
      truncated: false,
    });
    expect(output).toHaveProperty("entries.length", 4);
  });
});

describe("the calls of one step", () => {
  /** Hands them over as the AI SDK does: the next once `onToolCall` returns. */
  async function runStep(
    calls: { id: string; tool: string; input: unknown }[],
    options: {
      runTask: RunTask;
      stop?: AbortSignal;
    },
  ) {
    const results: { id: string; result: unknown }[] = [];
    const onToolCall = createOnToolCall<UIMessage>({
      workspaceRoot: workspace,
      mode: "build",
      sandbox: { isOn: false, reason: "tests" },
      reads,
      repeatedCalls: null,
      schedule: createCallSchedule(),
      checkpoints: { record: (_tool, _input, run) => run() },
      permissions: {
        check: async () => ({ outsideSandbox: false }),
        searchFilter: () => () => false,
      },
      runTask: options.runTask,
      watchCall: () => ({ signal: options.stop, done() {} }),
      getAddToolOutput: () => (result) => {
        results.push({
          id: result.toolCallId,
          result:
            result.state === "output-error" ? result.errorText : result.output,
        });
      },
    });
    for (const { id, tool, input } of calls) {
      await onToolCall({
        toolCall: { toolCallId: id, toolName: tool, input },
      });
    }
    return results;
  }
  const explore = (id: string) => ({
    id,
    tool: "task",
    input: { agent: "explore", description: id, prompt: "Look" },
  });
  const ended = (text: string): TaskOutput => ({
    agent: "explore",
    outcome: "completed",
    text,
    cut: false,
    sessionId: "child",
  });

  test("a call in a project that is gone is answered, or the turn would wait for ever", async () => {
    await rm(workspace, { recursive: true });
    const [answer, ...others] = await runStep(
      [{ id: "1", tool: "read_file", input: { path: "a.txt" } }],
      { runTask: () => Promise.reject(new Error("no task was called")) },
    );

    expect(answer).toEqual({
      id: "1",
      result: expect.stringContaining("no such file or directory"),
    });
    expect(others).toEqual([]);
  });

  test("explores overlap, and an edit after them waits for both", async () => {
    let running = 0;
    let most = 0;
    let seenByExplores: boolean[] = [];

    const results = await runStep(
      [
        explore("A"),
        explore("B"),
        {
          id: "write",
          tool: "write_file",
          input: { path: "new.ts", content: "x" },
        },
      ],
      {
        runTask: async ({ description }) => {
          running += 1;
          most = Math.max(most, running);
          await Bun.sleep(description === "A" ? 40 : 10);
          seenByExplores = [
            ...seenByExplores,
            await Bun.file(path.join(workspace, "new.ts")).exists(),
          ];
          running -= 1;
          return ended(description);
        },
      },
    );

    expect(most).toBe(2);
    expect(seenByExplores).toEqual([false, false]);
    expect(results.map(({ id }) => id)).toEqual(["B", "A", "write"]);
  });

  test("a call that waits when the user stops never runs", async () => {
    const stop = new AbortController();

    const results = await runStep(
      [
        explore("A"),
        {
          id: "write",
          tool: "write_file",
          input: { path: "new.ts", content: "x" },
        },
      ],
      {
        stop: stop.signal,
        runTask: async () => {
          stop.abort();
          return ended("what it had");
        },
      },
    );

    expect(results.at(-1)).toEqual({
      id: "write",
      result: "Not run. The user stopped the turn.",
    });
    expect(await Bun.file(path.join(workspace, "new.ts")).exists()).toBe(false);
  });
});
