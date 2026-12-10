export type LineItem = { sku: string; unitPrice: number; quantity: number };

/** Sum of unit price times quantity, in cents. */
export function computeOrderTotal(items: readonly LineItem[]): number {
  return items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
}
