import type { Product } from "../catalog/product";

export type CartLine = { product: Product; count: number };

export function addToCart(
  lines: readonly CartLine[],
  product: Product,
): CartLine[] {
  const isInCart = lines.some((line) => line.product.sku === product.sku);
  return isInCart
    ? lines.map((line) =>
        line.product.sku === product.sku
          ? { ...line, count: line.count + 1 }
          : line,
      )
    : [...lines, { product, count: 1 }];
}
