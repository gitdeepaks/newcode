import { expect, test } from "bun:test";
import {
  circle,
  rectangle,
  regularHexagon,
  rhombus,
  rightTriangle,
  square,
} from "../src/index";

test("perimeters", () => {
  expect(circle.perimeter(2)).toBeCloseTo(4 * Math.PI);
  expect(square.perimeter(1)).toBe(4);
  expect(rectangle.perimeter(1, 2)).toBe(6);
  expect(rightTriangle.perimeter(6, 8)).toBe(24);
  expect(regularHexagon.perimeter(1)).toBe(6);
  expect(rhombus.perimeter(2, 1)).toBe(8);
});
