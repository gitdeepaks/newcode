import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileReads, createRunTool } from "newcode-ai/client";
import { type EditCase, recordEditCases } from "./edit-cases";

let workDir: string;
let cases: EditCase[];

beforeEach(async () => {
  workDir = await realpath(await mkdtemp(join(tmpdir(), "edit-cases-")));
  cases = [];
});
afterEach(() => rm(workDir, { recursive: true, force: true }));

function runTool() {
  return recordEditCases(
    createRunTool({
      workspaceRoot: workDir,
      mode: "build",
      sandbox: { isOn: false, reason: "tests" },
      reads: createFileReads(),
    }),
    workDir,
    cases,
  );
}

test("keeps an edit an exact match would have failed, with the file as it was", async () => {
  await writeFile(join(workDir, "a.ts"), "\tconst a = 1;\n", "utf8");
  const run = runTool();
  await run("read_file", { path: "a.ts" });

  await run("edit_file", {
    path: "a.ts",
    oldString: "    const a = 1;",
    newString: "    const a = 2;",
  });

  expect(cases).toEqual([
    {
      tool: "edit_file",
      path: "a.ts",
      before: "\tconst a = 1;\n",
      edits: [{ oldString: "    const a = 1;", newString: "    const a = 2;" }],
      outcome: {
        applied: true,
        matchedBy: ["indentation-flexible"],
        after: "\tconst a = 2;\n",
      },
    },
  ]);
});

test("keeps a refused edit with the reason, and the file unchanged", async () => {
  await writeFile(join(workDir, "a.ts"), "x = 1\nx = 1\n", "utf8");
  const run = runTool();
  await run("read_file", { path: "a.ts" });

  await expect(
    run("multi_edit", {
      path: "a.ts",
      edits: [{ oldString: "x = 1", newString: "x = 2" }],
    }),
  ).rejects.toThrow("matches 2 places");

  expect(cases).toHaveLength(1);
  expect(cases[0]).toMatchObject({
    tool: "multi_edit",
    before: "x = 1\nx = 1\n",
    outcome: { applied: false },
  });
  expect(await readFile(join(workDir, "a.ts"), "utf8")).toBe("x = 1\nx = 1\n");
});

test("leaves out exact edits, other tools, and edits refused for another reason", async () => {
  await writeFile(join(workDir, "a.ts"), "const a = 1;\n", "utf8");
  const run = runTool();

  await expect(
    run("edit_file", { path: "a.ts", oldString: "1", newString: "2" }),
  ).rejects.toThrow("You hadn't read a.ts yet");
  await run("read_file", { path: "a.ts" });
  await run("edit_file", { path: "a.ts", oldString: "1", newString: "2" });

  expect(cases).toEqual([]);
});
