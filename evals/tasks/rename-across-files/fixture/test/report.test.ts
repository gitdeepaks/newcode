import { expect, test } from "bun:test";
import { formatReceipt } from "../src/index";

test("formatReceipt lists items and the total", () => {
  expect(formatReceipt([{ sku: "mug", unitPrice: 1200, quantity: 2 }])).toBe(
    "mug x2\nTotal: 24.00",
  );
});
