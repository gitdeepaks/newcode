import type { CartLine } from "./cart";

export function subtotal(lines: readonly CartLine[]): number {
  return lines.reduce(
    (sum, { product, count }) => sum + product.cents * count,
    0,
  );
}

export function weight(lines: readonly CartLine[]): number {
  return lines.reduce(
    (sum, { product, count }) => sum + product.grams * count,
    0,
  );
}
