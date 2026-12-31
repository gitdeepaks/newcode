import { describe, expect, test } from "bun:test";
import { applyEdits } from "./edit-engine";

/** Time that this process computed, whatever else keeps the computer busy. */
const cpuMs = () => process.cpuUsage().user / 1_000;

describe("applyEdits", () => {
  test("replaces an exact match", () => {
    const result = applyEdits("const a = 1;\nconst b = 2;\n", [
      { oldString: "const b = 2;", newString: "const b = 3;" },
    ]);

    expect(result).toMatchObject({
      ok: true,
      value: {
        content: "const a = 1;\nconst b = 3;\n",
        replacements: 1,
        matchedBy: ["exact"],
      },
    });
  });

  test("returns the change as a unified diff, with the new line count", () => {
    const result = applyEdits(
      "a\nb\nc\n",
      [{ oldString: "b", newString: "B\nB2" }],
      "src/x.ts",
    );

    expect(result.ok && result.value.change).toEqual({
      diff: "--- src/x.ts\n+++ src/x.ts\n@@ -1,3 +1,4 @@\n a\n-b\n+B\n+B2\n c\n",
      linesAdded: 2,
      linesRemoved: 1,
      totalLines: 4,
      diffTruncated: false,
    });
  });

  test("names the lines of every match when one is ambiguous", () => {
    const result = applyEdits("x();\ny();\nx();\n", [
      { oldString: "x();", newString: "z();" },
    ]);

    expect(result).toEqual({
      ok: false,
      error: { kind: "ambiguous", edit: 0, lines: [1, 3] },
    });
  });

  test("matches lines whose trailing whitespace the model left out, and keeps it", () => {
    const file = "if (a) {  \n  run();\t\n  stop();\n}\n";

    const result = applyEdits(file, [
      {
        oldString: "if (a) {\n  run();\n  stop();",
        newString: "if (a) {\n  run();\n  pause();",
      },
    ]);

    expect(result).toMatchObject({
      ok: true,
      value: {
        content: "if (a) {  \n  run();\t\n  pause();\n}\n",
        replacements: 1,
        matchedBy: ["line-trimmed"],
      },
    });
  });

  test("keeps a CRLF file's line endings when the model writes LF", () => {
    const file = "a = 1\r\nb = 2\r\nc = 3\r\n";

    const result = applyEdits(file, [
      { oldString: "b = 2\nc = 3\n", newString: "b = 20\nbb = 21\nc = 3\n" },
    ]);

    expect(result.ok && result.value.content).toBe(
      "a = 1\r\nb = 20\r\nbb = 21\r\nc = 3\r\n",
    );
  });

  test("keeps LF when the model writes CRLF into an LF file", () => {
    const result = applyEdits("a\nb\n", [
      { oldString: "a\r\nb", newString: "a\r\nx\r\nb" },
    ]);

    expect(result.ok && result.value.content).toBe("a\nx\nb\n");
  });

  test("writes new lines in the file's tabs when the model used spaces", () => {
    const file = "function f() {\n\tif (x) {\n\t\treturn 1;\n\t}\n}\n";

    const result = applyEdits(file, [
      {
        oldString: "    if (x) {\n        return 1;\n    }",
        newString: "    if (x) {\n        log(x);\n        return 1;\n    }",
      },
    ]);

    expect(result).toMatchObject({
      ok: true,
      value: {
        content:
          "function f() {\n\tif (x) {\n\t\tlog(x);\n\t\treturn 1;\n\t}\n}\n",
        replacements: 1,
        matchedBy: ["indentation-flexible"],
      },
    });
  });

  test("puts back the indentation the model left out", () => {
    const file = "class A {\n  m() {\n    a();\n  }\n}\n";

    const result = applyEdits(file, [
      { oldString: "m() {\n  a();\n}", newString: "m() {\n  a();\n  b();\n}" },
    ]);

    expect(result.ok && result.value.content).toBe(
      "class A {\n  m() {\n    a();\n    b();\n  }\n}\n",
    );
  });

  test("matches a line whose spacing inside differs", () => {
    const file = "const total  =  price * count;\nreturn total;\n";

    const result = applyEdits(file, [
      {
        oldString: "const total = price * count;",
        newString: "const total = price * count * tax;",
      },
    ]);

    expect(result).toMatchObject({
      ok: true,
      value: {
        content: "const total = price * count * tax;\nreturn total;\n",
        replacements: 1,
        matchedBy: ["whitespace-normalized"],
      },
    });
  });

  test("places a block by its first and last lines when a line between was misremembered", () => {
    const file = [
      "function total(items) {",
      "  let sum = 0;",
      "  for (const item of items) sum += item.price;",
      "  return sum;",
      "}",
      "",
    ].join("\n");

    const result = applyEdits(file, [
      {
        oldString: [
          "function total(items) {",
          "  let sum = 0;",
          "  for (const item of items) sum += item.cost;",
          "  return sum;",
          "}",
        ].join("\n"),
        newString: [
          "function total(items) {",
          "  let sum = 0;",
          "  for (const item of items) sum += item.cost;",
          "  return Math.round(sum);",
          "}",
        ].join("\n"),
      },
    ]);

    expect(result).toMatchObject({
      ok: true,
      value: {
        // The line the model only misremembered stays as the file has it.
        content: [
          "function total(items) {",
          "  let sum = 0;",
          "  for (const item of items) sum += item.price;",
          "  return Math.round(sum);",
          "}",
          "",
        ].join("\n"),
        replacements: 1,
        matchedBy: ["anchor"],
      },
    });
  });

  test("doesn't place a block by its ends when the lines between are unlike", () => {
    const file = "start();\nalpha();\nbeta();\nend();\n";

    const result = applyEdits(file, [
      {
        oldString:
          "start();\nsomethingElseEntirely(42);\nquiteDifferent();\nend();",
        newString: "start();\nend();",
      },
    ]);

    expect(result.ok).toBe(false);
  });

  test("matches typographic quotes and dashes with plain ones", () => {
    const file = "const title = “Hello” — world;\nconst x = 1;\n";

    const result = applyEdits(file, [
      {
        oldString: 'const title = "Hello" - world;\nconst x = 1;',
        newString: 'const title = "Hello" - world;\nconst x = 2;',
      },
    ]);

    expect(result.ok && result.value.content).toBe(
      "const title = “Hello” — world;\nconst x = 2;\n",
    );
  });

  test("says which lines are closest when nothing matches", () => {
    const file = "a();\nconst limit = 10;\nb();\n";

    const result = applyEdits(file, [
      { oldString: "const limit = 100;", newString: "const limit = 5;" },
    ]);

    expect(result).toEqual({
      ok: false,
      error: {
        kind: "not_found",
        edit: 0,
        closest: { line: 2, text: "const limit = 10;" },
      },
    });
  });

  test("names the lines of a loose match that is ambiguous", () => {
    const file = "  x();  \n  y();\n  x();\t\n";

    const result = applyEdits(file, [
      { oldString: "  x();", newString: "z();" },
    ]);

    // `  x();` is in the file exactly twice, as part of both lines.
    expect(result).toEqual({
      ok: false,
      error: { kind: "ambiguous", edit: 0, lines: [1, 3] },
    });
  });

  test("replaces every match with replaceAll", () => {
    const result = applyEdits("x();\ny();\nx();\n", [
      { oldString: "x();", newString: "z();", replaceAll: true },
    ]);

    expect(result).toMatchObject({
      ok: true,
      value: {
        content: "z();\ny();\nz();\n",
        replacements: 2,
        matchedBy: ["exact"],
      },
    });
  });

  test("applies edits in order, and none if one fails", () => {
    const file = "a = 1\nb = 2\n";

    expect(
      applyEdits(file, [
        { oldString: "a = 1", newString: "a = 10" },
        { oldString: "a = 10\nb = 2", newString: "a = 10\nb = 20" },
      ]),
    ).toMatchObject({
      ok: true,
      value: {
        content: "a = 10\nb = 20\n",
        replacements: 2,
        matchedBy: ["exact", "exact"],
      },
    });
    expect(
      applyEdits(file, [
        { oldString: "a = 1", newString: "a = 10" },
        { oldString: "c = 3", newString: "c = 30" },
      ]),
    ).toEqual({
      ok: false,
      error: { kind: "not_found", edit: 1, closest: null },
    });
  });

  test("a changed line keeps the trailing whitespace the model didn't see", () => {
    const file = "a = 1;  \nb = 2;\t\nc = 3;\n";

    const result = applyEdits(file, [
      { oldString: "a = 1;\nb = 2;", newString: "a = 10;\nb = 2;\nd = 4;" },
    ]);

    expect(result.ok && result.value.content).toBe(
      "a = 10;  \nb = 2;\t\nd = 4;\nc = 3;\n",
    );
  });

  test("puts the line break the model added at the end of newString", () => {
    const result = applyEdits("a  \nb\n", [
      { oldString: "a", newString: "a\n" },
    ]);

    expect(result.ok && result.value.content).toBe("a\n  \nb\n");
  });
});

// An edit runs on the thread that draws the screen and reads the keys.
describe("an edit that isn't found in a file with long lines", () => {
  /** Lines of 2,000 characters, as in a JSONL file, and no two alike. */
  function longLine(index: number): string {
    let text = `{"id":${index},"text":"`;
    for (let word = index * 1_000; text.length < 2_000; word++) {
      text += `${Bun.hash(`${word}`).toString(36)} `;
    }
    return `${text}"}`;
  }
  const file = Array.from({ length: 1_000 }, (_, index) => longLine(index));

  test("fails in a moment, and still points at the closest line", () => {
    const started = cpuMs();
    const result = applyEdits(file.join("\n"), [
      {
        oldString: longLine(7).replace('"id":7', '"id":"7"'),
        newString: "x",
      },
    ]);

    expect(cpuMs() - started).toBeLessThan(2_000);
    expect(result).toMatchObject({
      ok: false,
      error: { kind: "not_found", closest: { line: 8 } },
    });
  });

  test("a long line between two anchors must be the same", () => {
    const block = ["start();", longLine(1), "end();"];
    const started = cpuMs();
    const result = applyEdits(block.join("\n"), [
      {
        oldString: ["start();", longLine(2), "end();"].join("\n"),
        newString: "x",
      },
    ]);

    expect(cpuMs() - started).toBeLessThan(1_000);
    expect(result.ok).toBe(false);
  });
});
