import { expect, test } from "bun:test";
import { formatMoney, parseMoney } from "../src/utils/money";

test("writes the symbol, or the code without it", () => {
  expect(formatMoney(1_234, "USD")).toBe("$12.34");
  expect(formatMoney(1_234, "USD", false)).toBe("12.34 USD");
  expect(formatMoney(-500, "EUR")).toBe("-€5.00");
});

test("reads a price back into cents", () => {
  expect(parseMoney("$12.34")).toBe(1_234);
});
