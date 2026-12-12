import { expect, test } from "bun:test";
import { formatPrice, parsePrice } from "../src/pricing/format-price";

test("writes the symbol, or the code without it", () => {
  expect(formatPrice({ cents: 1_234, currency: "USD" })).toBe("$12.34");
  expect(
    formatPrice({ cents: 1_234, currency: "USD", showSymbol: false }),
  ).toBe("12.34 USD");
  expect(formatPrice({ cents: -500, currency: "EUR" })).toBe("-€5.00");
});

test("reads a price back into cents", () => {
  expect(parsePrice("$12.34")).toBe(1_234);
});
