import { expect, test } from "bun:test";
import {
  circle,
  rectangle,
  regularHexagon,
  rhombus,
  rightTriangle,
  square,
} from "../src/index";

test("areas", () => {
  expect(circle.area(1)).toBeCloseTo(Math.PI);
  expect(square.area(3)).toBe(9);
  expect(rectangle.area(2, 5)).toBe(10);
  expect(rightTriangle.area(3, 4)).toBe(6);
  expect(regularHexagon.area(2)).toBeCloseTo(10.392304845);
  expect(rhombus.area(5, 3)).toBe(15);
});
