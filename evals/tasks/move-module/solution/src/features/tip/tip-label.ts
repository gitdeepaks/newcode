import * as prices from "../../pricing/format-price";

export type TipEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validTipEntries(entries: TipEntry[]): TipEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function tipLabel(text: string, feeCents: number): string {
  return `Tip: ${prices.formatPrice({ cents: prices.parsePrice(text) + feeCents, currency: "GBP" })}`;
}
