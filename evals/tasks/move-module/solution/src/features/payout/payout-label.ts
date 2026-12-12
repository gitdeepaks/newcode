import { formatPrice } from "../../pricing/format-price";

export type PayoutEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validPayoutEntries(entries: PayoutEntry[]): PayoutEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function payoutLabel(
  subtotal: number,
  extras: number,
  currency: string,
): string {
  const total = formatPrice({
    cents: subtotal + extras,
    currency,
    showSymbol: false,
  });
  return `Payout total ${total}`;
}
