export type Store = {
  city: string;
  /** Opening hours in 24-hour time, such as "9:30-17:00". Never past midnight. */
  hours: string;
};

export function findStore(
  stores: readonly Store[],
  city: string,
): Store | undefined {
  return stores.find((store) => store.city === city);
}
