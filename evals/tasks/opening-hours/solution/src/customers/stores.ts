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

export function openMinutes({ hours }: Store): number {
  const [from = "", to = ""] = hours.split("-");
  return toMinutes(to) - toMinutes(from);
}

function toMinutes(time: string): number {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return hour * 60 + minute;
}
