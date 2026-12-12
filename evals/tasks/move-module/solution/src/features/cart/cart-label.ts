import { formatPrice } from "../../pricing/format-price";

export type CartEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validCartEntries(entries: CartEntry[]): CartEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function cartLabel(cents: number): string {
  return `Cart: ${formatPrice({ cents, currency: "USD" })}`;
}
