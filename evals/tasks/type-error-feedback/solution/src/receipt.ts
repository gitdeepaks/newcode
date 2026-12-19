import { sumBy } from "./lists";

export type Item = { name: string; cents: number; count: number };

/** One line for each item. */
export function receipt(items: Item[]): string {
  return items.map(({ name, count }) => `- ${count} ${name}`).join("\n");
}

/** The price of all items, such as `675 cents`. */
export function total(items: Item[]): string {
  return `${sumBy(({ cents, count }) => cents * count, items)} cents`;
}
