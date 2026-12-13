import { expect, test } from "bun:test";
import { applyCoupon, findCoupon } from "../src/pricing/coupons";

const ten = { code: "TEN", percentOff: 10, expiresAt: 0 };

test("takes the coupon's percentage off", () => {
  expect(applyCoupon(1_000, ten)).toBe(900);
});

test("finds a coupon whatever the case", () => {
  expect(findCoupon([ten], " ten ")).toBe(ten);
});
