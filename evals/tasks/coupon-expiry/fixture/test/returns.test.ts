import { expect, test } from "bun:test";
import { pay, placeOrder, ship } from "../src/orders/orders";
import { isFreeReturn } from "../src/orders/returns";

const order = ship(pay(placeOrder("c1", [], 500)));

test("returns are free for two weeks", () => {
  expect(isFreeReturn({ order, daysSinceDelivery: 14 })).toBe(true);
  expect(isFreeReturn({ order, daysSinceDelivery: 15 })).toBe(false);
});
