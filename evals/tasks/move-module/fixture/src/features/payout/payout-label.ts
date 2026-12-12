import { formatMoney } from "../../utils/money";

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
  const total = formatMoney(subtotal + extras, currency, false);
  return `Payout total ${total}`;
}
