import { expect, test } from "bun:test";
import { textWidth } from "./text-width";
import { wrapText } from "./wrap-text";

test("loses nothing, and no line is too wide", () => {
  for (const text of [
    "rm -rf build/one build/two build/three",
    `rm ${"x".repeat(50)} y`,
    "rm 日本語のファイル名 café 👩‍👩‍👧 b",
    "\u{1fa60}".repeat(20),
    "",
    "   ",
  ]) {
    const lines = wrapText(text, 12);
    expect(lines.join("")).toBe(text);
    for (const line of lines) {
      expect(textWidth(line)).toBeLessThanOrEqual(12);
    }
  }
});

test("breaks at a space where it can", () => {
  expect(wrapText("rm -rf build dist", 10)).toEqual(["rm -rf ", "build dist"]);
});

test("counts the symbols that are drawn wider than Bun says", () => {
  // One column by the Unicode table, two in OpenTUI's.
  expect(textWidth("\u{1fa60}")).toBe(2);
  expect(wrapText(`${"\u{1fa60}".repeat(5)}abc`, 10)).toEqual([
    "\u{1fa60}".repeat(5),
    "abc",
  ]);
});
