import { expect, test } from "bun:test";
import { formatMoney } from "../src/pricing/currency";
import { withTax } from "../src/pricing/tax";

test("adds the country's tax", () => {
  expect(withTax(1_000, "DE")).toBe(1_190);
});

test("formats money", () => {
  expect(formatMoney(1_250, "EUR")).toBe("€12.50");
});
