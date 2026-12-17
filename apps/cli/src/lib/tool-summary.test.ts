import { describe, expect, test } from "bun:test";
import { formatToolSummary } from "./tool-summary";

const change = {
  diff: "",
  linesAdded: 3,
  linesRemoved: 1,
  totalLines: 40,
  diffTruncated: false,
};

describe("formatToolSummary", () => {
  test("an edit says how many lines it added and removed", () => {
    expect(
      formatToolSummary({
        name: "edit_file",
        state: "output-available",
        input: { path: "a.ts", oldString: "x", newString: "y" },
        output: { replacements: 1, matchedBy: ["exact"], change },
      }),
    ).toBe("[tool: edit_file] a.ts: +3 -1");
  });

  test("an edit from before diffs says how many replacements", () => {
    expect(
      formatToolSummary({
        name: "edit_file",
        state: "output-available",
        input: { path: "a.ts", oldString: "x", newString: "y" },
        output: { replacements: 2 },
      }),
    ).toBe("[tool: edit_file] a.ts: 2 replacements");
  });

  test("multi_edit names its file and edits", () => {
    const input = {
      path: "a.ts",
      edits: [
        { oldString: "a", newString: "b" },
        { oldString: "c", newString: "d" },
      ],
    };
    expect(
      formatToolSummary({
        name: "multi_edit",
        state: "input-available",
        input,
      }),
    ).toBe("[tool: multi_edit] editing a.ts (2 edits)");
    expect(
      formatToolSummary({
        name: "multi_edit",
        state: "output-available",
        input,
        output: { replacements: 2, change },
      }),
    ).toBe("[tool: multi_edit] a.ts: +3 -1");
  });

  test("a write says whether the file is new", () => {
    expect(
      formatToolSummary({
        name: "write_file",
        state: "output-available",
        input: { path: "a.ts", content: "x" },
        output: { bytesWritten: 12, created: true, change },
      }),
    ).toBe("[tool: write_file] a.ts: new, 40 lines");
  });

  test("a patch names its files", () => {
    const input = {
      patch: [
        "*** Begin Patch",
        "*** Update File: a.py",
        "-a",
        "+b",
        "*** Delete File: b.py",
        "*** End Patch",
      ].join("\n"),
    };
    expect(
      formatToolSummary({
        name: "apply_patch",
        state: "input-available",
        input,
      }),
    ).toBe("[tool: apply_patch] patching a.py, b.py");
    expect(
      formatToolSummary({
        name: "apply_patch",
        state: "output-available",
        input,
        output: {
          files: [
            { path: "a.py", action: "updated", change },
            { path: "b.py", action: "deleted", change: null },
          ],
        },
      }),
    ).toBe("[tool: apply_patch] updated a.py, deleted b.py: +3 -1");
  });
});
