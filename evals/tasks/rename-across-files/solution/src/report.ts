import { computeOrderTotal, type LineItem } from "./cart";

export function formatReceipt(items: readonly LineItem[]): string {
  const lines = items.map((item) => `${item.sku} x${item.quantity}`);
  return [
    ...lines,
    `Total: ${(computeOrderTotal(items) / 100).toFixed(2)}`,
  ].join("\n");
}
