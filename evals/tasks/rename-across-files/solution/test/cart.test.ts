import { expect, test } from "bun:test";
import { checkoutSummary, computeOrderTotal } from "../src/index";

const items = [
  { sku: "mug", unitPrice: 1200, quantity: 2 },
  { sku: "tea", unitPrice: 450, quantity: 1 },
];

test("computeOrderTotal sums unit price times quantity", () => {
  expect(computeOrderTotal(items)).toBe(2850);
});

test("checkoutSummary adds shipping", () => {
  expect(checkoutSummary(items, 500)).toEqual({
    subtotal: 2850,
    shipping: 500,
    total: 3350,
  });
});
