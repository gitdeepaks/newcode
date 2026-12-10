import { computeOrderTotal, type LineItem } from "./cart";

export function checkoutSummary(
  items: readonly LineItem[],
  shippingCents: number,
) {
  const subtotal = computeOrderTotal(items);
  return { subtotal, shipping: shippingCents, total: subtotal + shippingCents };
}
