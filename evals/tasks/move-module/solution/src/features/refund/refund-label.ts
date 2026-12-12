import * as prices from "../../pricing/format-price";

export type RefundEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validRefundEntries(entries: RefundEntry[]): RefundEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function refundLabel(text: string, feeCents: number): string {
  return `Refund: ${prices.formatPrice({ cents: prices.parsePrice(text) + feeCents, currency: "GBP" })}`;
}
