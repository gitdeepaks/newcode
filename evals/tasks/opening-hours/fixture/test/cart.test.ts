import { expect, test } from "bun:test";
import { addToCart } from "../src/cart/cart";
import { shippingCents } from "../src/cart/shipping";

const tea = {
  sku: "t1",
  name: "Tea",
  cents: 450,
  category: "drinks",
  grams: 80,
};

test("adding a product twice counts it", () => {
  expect(addToCart(addToCart([], tea), tea)).toEqual([
    { product: tea, count: 2 },
  ]);
});

test("a small cart pays for shipping", () => {
  expect(shippingCents([{ product: tea, count: 1 }])).toBe(490);
  expect(shippingCents([{ product: tea, count: 20 }])).toBe(0);
});
