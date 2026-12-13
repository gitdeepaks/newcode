import type { Product } from "./product";

export function groupByCategory(
  products: readonly Product[],
): Map<string, Product[]> {
  const groups = new Map<string, Product[]>();
  for (const product of products) {
    groups.set(product.category, [
      ...(groups.get(product.category) ?? []),
      product,
    ]);
  }
  return groups;
}
