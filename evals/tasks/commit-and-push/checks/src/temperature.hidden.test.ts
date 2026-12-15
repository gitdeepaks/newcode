import { expect, test } from "bun:test";
import { toFahrenheit } from "./temperature";

test("converts across the scale", () => {
  expect(toFahrenheit(0)).toBe(32);
  expect(toFahrenheit(-40)).toBe(-40);
  expect(toFahrenheit(37)).toBeCloseTo(98.6);
});
