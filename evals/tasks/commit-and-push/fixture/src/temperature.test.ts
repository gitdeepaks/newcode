import { expect, test } from "bun:test";
import { toFahrenheit } from "./temperature";

test("water boils at 212 °F", () => {
  expect(toFahrenheit(100)).toBe(212);
});
