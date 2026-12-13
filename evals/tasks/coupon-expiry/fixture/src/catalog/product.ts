export type Product = {
  sku: string;
  name: string;
  cents: number;
  category: string;
  grams: number;
};

export function describeProduct({ name, category }: Product): string {
  return `${name} (${category})`;
}
