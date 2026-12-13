import type { CartLine } from "./cart";
import { subtotal, weight } from "./totals";

const FREE_FROM_CENTS = 5_000;

export function shippingCents(lines: readonly CartLine[]): number {
  if (lines.length === 0 || subtotal(lines) >= FREE_FROM_CENTS) {
    return 0;
  }
  return weight(lines) > 2_000 ? 990 : 490;
}
