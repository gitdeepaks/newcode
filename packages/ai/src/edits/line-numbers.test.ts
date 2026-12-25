import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRunTool } from "../client";
import { modelOutputOf } from "../tools/registry";
import { createFileReads } from "./file-reads";

let workspace: string;
let runTool: ReturnType<typeof createRunTool>;

beforeEach(async () => {
  workspace = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-ln-")));
  runTool = createRunTool({
    workspaceRoot: workspace,
    mode: "build",
    sandbox: { isOn: false, reason: "tests" },
    reads: createFileReads(),
  });
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

const write = (file: string, content: string) =>
  writeFile(path.join(workspace, file), content);
const onDisk = (file: string) => readFile(path.join(workspace, file), "utf8");

/** What the model reads of a call. */
async function asModel(
  name: "read_file" | "grep",
  input: object,
): Promise<string> {
  const { type, value } = modelOutputOf(name, await runTool(name, input));
  expect(type).toBe("text");
  return String(value);
}

const CODE = "function add(a, b) {\n\treturn a - b;\n}\n\nadd(1, 2);\n";

describe("read_file gives the model line numbers", () => {
  test("of the whole file", async () => {
    await write("a.js", "one\n\n\tthree");
    expect(await asModel("read_file", { path: "a.js" })).toBe(
      "1\tone\n2\t\n3\t\tthree",
    );
  });

  test("of a part, with where it is and how to read on", async () => {
    await write("a.js", "a\nb\nc\nd\ne");
    expect(
      await asModel("read_file", { path: "a.js", offset: 1, limit: 2 }),
    ).toBe("2\tb\n3\tc\n\n(Lines 2 to 3 of 5. To read on, pass offset: 3.)");
    expect(await asModel("read_file", { path: "a.js", offset: 3 })).toBe(
      "4\td\n5\te\n\n(Lines 4 to 5 of 5.)",
    );
  });

  test("and stops between lines at 6 KB, so none is half shown", async () => {
    const line = "x".repeat(1_000);
    await write("big.js", Array(20).fill(line).join("\n"));
    const text = await asModel("read_file", { path: "big.js" });
    expect(text).toContain(`6\t${line}\n\n(Lines 1 to 6 of 20.`);
    expect(text).toContain("pass offset: 6.)");
  });

  test("and says when a single line is too long", async () => {
    await write("min.js", `${"x".repeat(10_000)}\nend`);
    const text = await asModel("read_file", { path: "min.js" });
    expect(text).toContain("Line 1 is longer than this and was cut.");
    expect(text).toContain("pass offset: 1.)");
  });

  test("of nothing, for an empty file or past the end", async () => {
    await write("empty.js", "");
    expect(await asModel("read_file", { path: "empty.js" })).toBe(
      "(The file is empty.)",
    );
    await write("a.js", "a\nb");
    expect(await asModel("read_file", { path: "a.js", offset: 9 })).toBe(
      "(Nothing there: the file has 2 lines.)",
    );
  });
});

test("outputs stored before line numbers still reach the model", () => {
  expect(
    modelOutputOf("read_file", {
      content: "a\nb",
      totalLines: 9,
      truncated: true,
    }),
  ).toEqual({ type: "text", value: "a\nb\n\n(Part of a file of 9 lines.)" });
  expect(
    modelOutputOf("grep", {
      matches: [{ path: "a.js", line: 3, text: "x" }],
      truncated: false,
    }),
  ).toEqual({ type: "text", value: "a.js\n3\tx" });
  expect(
    modelOutputOf("grep", {
      matches: [{ path: "a.js", line: 3, text: "x" }],
      truncated: true,
    }).value,
  ).toContain("More matches were left out. Narrow the search");
});

describe("line numbers copied into an edit stay out of the file", () => {
  beforeEach(async () => {
    await write("a.js", CODE);
    await runTool("read_file", { path: "a.js" });
  });

  const FIXED = CODE.replace("a - b", "a + b");
  test.each([
    ["in both", "2\t\treturn a - b;\n3\t}", "2\t\treturn a + b;\n3\t}", FIXED],
    ["in oldString", "2\t\treturn a - b;\n3\t}", "\treturn a + b;\n}", FIXED],
    ["in one line", "2\t\treturn a - b;", "2\t\treturn a + b;", FIXED],
    [
      "with a new line that has none",
      "2\t\treturn a - b;",
      "\t// Sum.\n2\t\treturn a + b;",
      FIXED.replace("\treturn", "\t// Sum.\n\treturn"),
    ],
    [
      "with a new blank line",
      "2\t\treturn a - b;\n3\t}",
      "2\t\treturn a + b;\n3\n4\t}",
      FIXED.replace(";\n}", ";\n\n}"),
    ],
  ])("edit_file, %s", async (_, oldString, newString, expected) => {
    await runTool("edit_file", { path: "a.js", oldString, newString });
    expect(await onDisk("a.js")).toBe(expected);
  });

  test.each([
    ["a changed line", "\treturn a - b;", "2\t\treturn a + b;"],
    ["a line that stays", "}\n", "3\t}\n4\t// End.\n"],
    [
      "lines numbered on purpose",
      "}\n\nadd(1, 2);",
      "1\t}\n2\t\n3\tadd(1, 2);",
    ],
  ])(
    "numbers only in the new text are refused, not guessed at: %s",
    async (_, oldString, newString) => {
      const why = "starts with the line numbers of read_file";
      await expect(
        runTool("edit_file", { path: "a.js", oldString, newString }),
      ).rejects.toThrow(why);
      const added = newString
        .trimEnd()
        .split("\n")
        .map((line) => `+${line}`);
      await expect(
        runTool("apply_patch", {
          patch: `*** Begin Patch\n*** Update File: a.js\n@@ function add(a, b) {\n${added.join("\n")}\n*** End Patch`,
        }),
      ).rejects.toThrow(why);
      expect(await onDisk("a.js")).toBe(CODE);
    },
  );

  test("a numbered line isn't looked for in the middle of another", async () => {
    await write("b.js", "a\nb 3\tx\nx\n");
    await runTool("read_file", { path: "b.js" });
    await expect(
      runTool("edit_file", {
        path: "b.js",
        oldString: "3\tx",
        newString: "3\ty",
      }),
    ).rejects.toThrow("oldString matches 2 places in b.js");
    expect(await onDisk("b.js")).toBe("a\nb 3\tx\nx\n");
  });

  test("a blank line, whose tab models drop", async () => {
    await runTool("edit_file", {
      path: "a.js",
      oldString: "3\t}\n4\n5\tadd(1, 2);",
      newString: "3\t}\n4\n5\tadd(3, 4);",
    });
    expect(await onDisk("a.js")).toBe(CODE.replace("1, 2", "3, 4"));
  });

  test("multi_edit, after an edit that moved the lines", async () => {
    await runTool("multi_edit", {
      path: "a.js",
      edits: [
        { oldString: "1\tfunction", newString: "1\t// Adds.\nfunction" },
        { oldString: "5\tadd(1, 2);", newString: "5\tadd(3, 4);" },
      ],
    });
    expect(await onDisk("a.js")).toBe(
      `// Adds.\n${CODE.replace("1, 2", "3, 4")}`,
    );
  });

  test("apply_patch", async () => {
    await runTool("apply_patch", {
      patch:
        "*** Begin Patch\n*** Update File: a.js\n@@ 1\tfunction add(a, b) {\n-2\t\treturn a - b;\n+2\t\treturn a + b;\n 3\t}\n*** End Patch",
    });
    expect(await onDisk("a.js")).toBe(CODE.replace("a - b", "a + b"));
  });

  test("write_file and a patch's new file are refused, and say why", async () => {
    const why = "starts with the line numbers of read_file";
    const numbered = "1\tfunction add(a, b) {\n2\t\treturn a + b;\n3\t}\n";
    await expect(
      runTool("write_file", { path: "a.js", content: numbered }),
    ).rejects.toThrow(why);
    await expect(
      runTool("write_file", { path: "new.js", content: numbered }),
    ).rejects.toThrow(why);
    await expect(
      runTool("write_file", {
        path: "a.js",
        content: "// New.\n1\tfunction add(a, b) {\n",
      }),
    ).rejects.toThrow(why);
    await expect(
      runTool("apply_patch", {
        patch:
          "*** Begin Patch\n*** Add File: new.js\n+1\tone\n+2\ttwo\n*** End Patch",
      }),
    ).rejects.toThrow(why);
    expect(await onDisk("a.js")).toBe(CODE);
    expect(await Bun.file(path.join(workspace, "new.js")).exists()).toBe(false);
  });
});

test("a file whose own lines start with numbers is edited as it is", async () => {
  await write("ids.tsv", "1\tAda\n2\tAlan\n");
  await runTool("read_file", { path: "ids.tsv" });
  await runTool("edit_file", {
    path: "ids.tsv",
    oldString: "2\tAlan",
    newString: "2\tGrace\n3\tAlan",
  });
  expect(await onDisk("ids.tsv")).toBe("1\tAda\n2\tGrace\n3\tAlan\n");

  // Copied with read_file's numbers as well.
  await runTool("edit_file", {
    path: "ids.tsv",
    oldString: "1\t1\tAda",
    newString: "1\t1\tEdsger",
  });
  // Only one of the new lines has them.
  await runTool("edit_file", {
    path: "ids.tsv",
    oldString: "2\t2\tGrace\n3\t3\tAlan",
    newString: "2\t2\tGrace\n3\tKen",
  });
  await runTool("write_file", {
    path: "ids.tsv",
    content: `${await onDisk("ids.tsv")}4\tBarbara\n`,
  });
  expect(await onDisk("ids.tsv")).toBe(
    "1\tEdsger\n2\tGrace\n3\tKen\n4\tBarbara\n",
  );
});

describe("grep", () => {
  test("groups matches by file, from the workspace root", async () => {
    await write("a.js", CODE);
    expect(await asModel("grep", { pattern: "add\\(" })).toBe(
      "a.js\n1\tfunction add(a, b) {\n5\tadd(1, 2);",
    );
    expect(await asModel("grep", { pattern: "nowhere" })).toBe("No matches.");
  });

  test("cuts a long line around the match", async () => {
    await write("min.js", `${"é".repeat(5_000)}needle${"b".repeat(5_000)}`);
    const text = await asModel("grep", { pattern: "needle" });
    expect(text).toContain("needle");
    expect(text).toContain("…");
    expect(text.length).toBeLessThan(300);
  });

  test("stops at a total size, and says how much is left out, where, and how to narrow", async () => {
    const line = `match ${"x".repeat(150)}`;
    for (let file = 10; file < 40; file++) {
      await write(`f${file}.js`, `${Array(20).fill(line).join("\n")}\n`);
    }
    const output = await runTool("grep", { pattern: "match" });
    const text = String(modelOutputOf("grep", output).value);

    expect(text.length).toBeLessThan(18_000);
    expect(output.matches.length + (output.omitted?.matches ?? 0)).toBe(600);
    expect(text).toContain(`${output.omitted?.matches} more matches in`);
    expect(text).toMatch(/Left out: .*f\d\d\.js \(20\)/);
    expect(text).toContain("Narrow the search with `path`, `glob` or a longer");
  });

  test("gives 50 matches of one file, and counts the rest", async () => {
    await write("many.js", "match\n".repeat(1_160));
    await write("fifty.js", "match\n".repeat(50));
    const output = await runTool("grep", { pattern: "match" });
    expect(output.matches).toHaveLength(100);
    expect(output.omitted).toEqual({
      matches: 1_110,
      fileCount: 1,
      files: [{ path: "many.js", matches: 1_110 }],
    });
  });
});
