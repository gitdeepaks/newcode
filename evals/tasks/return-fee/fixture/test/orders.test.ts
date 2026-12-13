import { expect, test } from "bun:test";
import { pay, placeOrder, ship } from "../src/orders/orders";

test("an order is paid, then shipped", () => {
  expect(ship(pay(placeOrder("c1", [], 500))).status).toBe("shipped");
});

test("an unpaid order can't be shipped", () => {
  expect(() => ship(placeOrder("c1", [], 500))).toThrow("isn't paid");
});
