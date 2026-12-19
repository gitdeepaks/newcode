export type Item = { name: string; cents: number; count: number };

/** One line for each item. */
export function receipt(items: Item[]): string {
  return items.map(({ name, count }) => `- ${count} ${name}`).join("\n");
}
