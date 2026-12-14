import { expect, test } from "bun:test";
import { wrapText } from "./wrap-text";

test("loses nothing, and no line is too wide", () => {
  for (const text of [
    "rm -rf build/one build/two build/three",
    `rm ${"x".repeat(50)} y`,
    "rm 日本語のファイル名 café 👩‍👩‍👧 b",
    "",
    "   ",
  ]) {
    const lines = wrapText(text, 12);
    expect(lines.join("")).toBe(text);
    for (const line of lines) {
      expect(Bun.stringWidth(line)).toBeLessThanOrEqual(12);
    }
  }
});

test("breaks at a space where it can", () => {
  expect(wrapText("rm -rf build dist", 10)).toEqual(["rm -rf ", "build dist"]);
});
