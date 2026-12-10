import { calcTotal, type LineItem } from "./cart";

export function checkoutSummary(
  items: readonly LineItem[],
  shippingCents: number,
) {
  const subtotal = calcTotal(items);
  return { subtotal, shipping: shippingCents, total: subtotal + shippingCents };
}
