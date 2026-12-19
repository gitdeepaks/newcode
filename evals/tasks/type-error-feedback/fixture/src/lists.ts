/** Adds up what `select` gives for each item. */
export function sumBy<T>(select: (item: T) => number, items: T[]): number {
  return items.reduce((sum, item) => sum + select(item), 0);
}
