import type { Product } from "./product";

export function searchProducts(
  products: readonly Product[],
  text: string,
): Product[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return products.filter(({ name }) =>
    words.every((word) => name.toLowerCase().includes(word)),
  );
}
