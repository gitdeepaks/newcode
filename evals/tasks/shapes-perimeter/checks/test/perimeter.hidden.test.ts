import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  circle,
  rectangle,
  regularHexagon,
  rhombus,
  rightTriangle,
  square,
} from "../src/index";

const ROOT = join(import.meta.dir, "..");

test("every shape has the right perimeter", () => {
  expect(circle.perimeter(1)).toBeCloseTo(2 * Math.PI);
  expect(square.perimeter(3)).toBe(12);
  expect(rectangle.perimeter(2, 5)).toBe(14);
  expect(rightTriangle.perimeter(3, 4)).toBe(12);
  expect(regularHexagon.perimeter(2)).toBe(12);
  expect(rhombus.perimeter(5, 3)).toBe(20);
});

test("the agent wrote test/perimeter.test.ts", () => {
  const path = join(ROOT, "test", "perimeter.test.ts");
  expect(existsSync(path)).toBe(true);
  expect(readFileSync(path, "utf8")).toContain("perimeter");
});

test("the changelog has the new line under Unreleased", () => {
  const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
  const unreleased = changelog.split("## Unreleased")[1];
  expect(unreleased).toContain("- Added perimeter() to all shapes");
});
