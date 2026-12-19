import { describe, expect, test } from "bun:test";
import { applyHunks, parsePatch } from "./patch";

describe("parsePatch", () => {
  test("reads added, deleted, updated and moved files", () => {
    const patch = [
      "*** Begin Patch",
      "*** Add File: src/new.ts",
      "+export const a = 1;",
      "+",
      "*** Delete File: old.txt",
      "*** Update File: src/app.ts",
      "*** Move to: src/main.ts",
      "@@ function start() {",
      " const x = 1;",
      "-run(x);",
      "+run(x, true);",
      "*** End Patch",
    ].join("\n");

    expect(parsePatch(patch)).toEqual({
      ok: true,
      value: [
        { kind: "add", path: "src/new.ts", content: "export const a = 1;\n\n" },
        { kind: "delete", path: "old.txt" },
        {
          kind: "update",
          path: "src/app.ts",
          moveTo: "src/main.ts",
          hunks: [
            {
              context: "function start() {",
              oldLines: ["const x = 1;", "run(x);"],
              newLines: ["const x = 1;", "run(x, true);"],
              atEndOfFile: false,
            },
          ],
        },
      ],
    });
  });

  test("reads several hunks, the first without @@", () => {
    const patch = [
      "*** Begin Patch",
      "*** Update File: a.py",
      " a",
      "-b",
      "+B",
      "@@",
      " y",
      "+z",
      "*** End of File",
      "*** End Patch",
    ].join("\n");

    const parsed = parsePatch(patch);

    expect(parsed.ok && parsed.value).toEqual([
      {
        kind: "update",
        path: "a.py",
        moveTo: null,
        hunks: [
          {
            context: null,
            oldLines: ["a", "b"],
            newLines: ["a", "B"],
            atEndOfFile: false,
          },
          {
            context: null,
            oldLines: ["y"],
            newLines: ["y", "z"],
            atEndOfFile: true,
          },
        ],
      },
    ]);
  });

  test("accepts a patch wrapped in a heredoc and blank lines", () => {
    const patch =
      "\n<<'EOF'\n*** Begin Patch\n*** Delete File: x\n*** End Patch\nEOF\n";

    expect(parsePatch(patch)).toEqual({
      ok: true,
      value: [{ kind: "delete", path: "x" }],
    });
  });

  test("says where a patch is malformed", () => {
    expect(
      parsePatch("*** Begin Patch\n*** Frobnicate: x\n*** End Patch"),
    ).toEqual({
      ok: false,
      error:
        "line 2: expected *** Add File:, *** Delete File: or *** Update File:, found `*** Frobnicate: x`",
    });
    expect(parsePatch("*** Update File: x\n-a")).toEqual({
      ok: false,
      error: "the patch must start with *** Begin Patch",
    });
    expect(
      parsePatch("*** Begin Patch\n*** Add File: x\nnot plus\n*** End Patch"),
    ).toEqual({
      ok: false,
      error:
        "line 3: every line of an added file starts with +, found `not plus`",
    });
  });
});

describe("applyHunks", () => {
  test("applies hunks in order, each after the one before", () => {
    const file = "x = 1\nprint(x)\nx = 1\nprint(x)\n";

    const result = applyHunks(file, [
      {
        context: null,
        oldLines: ["x = 1"],
        newLines: ["x = 2"],
        atEndOfFile: false,
      },
      {
        context: null,
        oldLines: ["x = 1"],
        newLines: ["x = 3"],
        atEndOfFile: false,
      },
    ]);

    expect(result).toEqual({
      ok: true,
      value: "x = 2\nprint(x)\nx = 3\nprint(x)\n",
    });
  });

  test("seeks the @@ context line first", () => {
    const file = "def a():\n    return 1\n\ndef b():\n    return 1\n";

    const result = applyHunks(file, [
      {
        context: "def b():",
        oldLines: ["    return 1"],
        newLines: ["    return 2"],
        atEndOfFile: false,
      },
    ]);

    expect(result).toEqual({
      ok: true,
      value: "def a():\n    return 1\n\ndef b():\n    return 2\n",
    });
  });

  test("matches loosely, keeping the file's whitespace and line endings", () => {
    const file = "\tif x:  \r\n\t\tgo()\r\n";

    const result = applyHunks(file, [
      {
        context: null,
        oldLines: ["    if x:", "        go()"],
        newLines: ["    if x:", "        go()", "        stop()"],
        atEndOfFile: false,
      },
    ]);

    expect(result).toEqual({
      ok: true,
      value: "\tif x:  \r\n\t\tgo()\r\n\t\tstop()\r\n",
    });
  });

  test("adds lines at the end when a hunk only adds", () => {
    expect(
      applyHunks("a\n", [
        { context: null, oldLines: [], newLines: ["b"], atEndOfFile: false },
      ]),
    ).toEqual({ ok: true, value: "a\nb\n" });
  });

  test("places an end-of-file hunk at the end", () => {
    expect(
      applyHunks("}\nmid\n}\n", [
        {
          context: null,
          oldLines: ["}"],
          newLines: ["}", "// end"],
          atEndOfFile: true,
        },
      ]),
    ).toEqual({ ok: true, value: "}\nmid\n}\n// end\n" });
  });

  test("says which hunk didn't match, with the closest lines", () => {
    expect(
      applyHunks("const limit = 10;\n", [
        {
          context: null,
          oldLines: ["const limit = 100;"],
          newLines: ["const limit = 5;"],
          atEndOfFile: false,
        },
      ]),
    ).toEqual({
      ok: false,
      error: {
        hunk: 0,
        reason: "lines not found",
        closest: { line: 1, text: "const limit = 10;" },
      },
    });
  });

  test("a blank line after a hunk, which the file doesn't have, is let go", () => {
    const parsed = parsePatch(
      [
        "*** Begin Patch",
        "*** Update File: a.ts",
        "@@",
        " a",
        "-b",
        "+B",
        "",
        "@@",
        "-d",
        "+D",
        "",
        "*** End Patch",
      ].join("\n"),
    );
    const [operation] = parsed.ok ? parsed.value : [];
    const hunks = operation?.kind === "update" ? operation.hunks : [];

    expect(applyHunks("a\nb\nc\nd\n", hunks)).toEqual({
      ok: true,
      value: "a\nB\nc\nD\n",
    });
    // Where the file has it, it is a line like any other.
    expect(applyHunks("b\na\nb\n\nd\n\n", hunks)).toEqual({
      ok: true,
      value: "b\na\nB\n\nD\n\n",
    });
  });
});
