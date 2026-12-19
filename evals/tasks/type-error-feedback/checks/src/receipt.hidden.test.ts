import { expect, test } from "bun:test";
import { total } from "./receipt";

test("adds up the prices, each times its count", () => {
  expect(
    total([
      { name: "Tea", cents: 250, count: 1 },
      { name: "Cake", cents: 85, count: 5 },
    ]),
  ).toBe("675 cents");
});
