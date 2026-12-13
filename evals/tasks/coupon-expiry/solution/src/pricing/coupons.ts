import { now } from "../platform/clock";
import { roundCents } from "./rounding";

export type Coupon = {
  code: string;
  percentOff: number;
  /** Milliseconds since 1970. */
  expiresAt: number;
};

export function applyCoupon(cents: number, coupon: Coupon): number {
  return roundCents(cents * (1 - coupon.percentOff / 100));
}

export function findCoupon(
  coupons: readonly Coupon[],
  code: string,
): Coupon | undefined {
  const wanted = code.trim().toUpperCase();
  return coupons.find((coupon) => coupon.code === wanted);
}

export function isExpired(coupon: Coupon): boolean {
  return now() > coupon.expiresAt;
}
