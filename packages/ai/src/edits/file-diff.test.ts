import { describe, expect, test } from "bun:test";
import { parsePatch } from "diff";
import { describeChange, trimDiff } from "./file-diff";

test("describes a change as a unified diff with counts", () => {
  expect(describeChange("src/a.ts", "a\nb\nc\n", "a\nB\nc\nd\n")).toEqual({
    diff: [
      "--- src/a.ts",
      "+++ src/a.ts",
      "@@ -1,3 +1,4 @@",
      " a",
      "-b",
      "+B",
      " c",
      "+d",
      "",
    ].join("\n"),
    linesAdded: 2,
    linesRemoved: 1,
    totalLines: 4,
    diffTruncated: false,
  });
});

test("describes a new file as all added", () => {
  expect(describeChange("new.txt", null, "x\ny\n")).toEqual({
    diff: [
      "--- /dev/null",
      "+++ new.txt",
      "@@ -0,0 +1,2 @@",
      "+x",
      "+y",
      "",
    ].join("\n"),
    linesAdded: 2,
    linesRemoved: 0,
    totalLines: 2,
    diffTruncated: false,
  });
});

test("doesn't show line endings as changes", () => {
  const change = describeChange("w.txt", "a\r\nb\r\n", "a\r\nc\r\n");

  expect(change.diff).not.toContain("\r");
  expect(change.linesRemoved).toBe(1);
});

test("cuts a long diff at a line, and says so", () => {
  const after = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");

  const change = describeChange("big.txt", "", after);

  expect(change.diffTruncated).toBe(true);
  expect(change.diff.length).toBeLessThanOrEqual(16 * 1024);
  expect(change.diff.endsWith("\n")).toBe(true);
  expect(() => parsePatch(change.diff)).not.toThrow();
  expect(change.linesAdded).toBe(5000);
});

describe("trimDiff", () => {
  const diff = [
    "--- a.ts",
    "+++ a.ts",
    "@@ -1,2 +1,2 @@",
    " a",
    "-b",
    "+B",
    "@@ -10,4 +10,5 @@",
    " j",
    "-k",
    "+K",
    "+K2",
    " l",
    " m",
    "",
  ].join("\n");

  test("leaves a short diff as it is", () => {
    expect(trimDiff(diff, { maxLines: 20 })).toEqual({ diff, hiddenLines: 0 });
  });

  test("cuts inside a hunk and fixes its counts, so it still parses", () => {
    const trimmed = trimDiff(diff, { maxLines: 5 });

    expect(trimmed).toEqual({
      diff: [
        "--- a.ts",
        "+++ a.ts",
        "@@ -1,2 +1,2 @@",
        " a",
        "-b",
        "+B",
        "@@ -10,2 +10 @@",
        " j",
        "-k",
        "",
      ].join("\n"),
      hiddenLines: 4,
    });
    expect(() => parsePatch(trimmed.diff)).not.toThrow();
  });

  test("cuts by bytes too", () => {
    const trimmed = trimDiff(diff, { maxBytes: 40 });

    expect(trimmed.hiddenLines).toBeGreaterThan(0);
    expect(Buffer.byteLength(trimmed.diff)).toBeLessThanOrEqual(40);
    expect(() => parsePatch(trimmed.diff)).not.toThrow();
  });
});
