import { expect, test } from "bun:test";
import { findStore } from "../src/customers/stores";

const paris = { city: "Paris", hours: "9:30-17:00" };

test("finds a store by city", () => {
  expect(findStore([paris], "Paris")).toBe(paris);
  expect(findStore([paris], "Rome")).toBeUndefined();
});
