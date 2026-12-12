import * as prices from "../../pricing/format-price";

export type AuctionEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validAuctionEntries(entries: AuctionEntry[]): AuctionEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function auctionLabel(text: string, feeCents: number): string {
  return `Auction: ${prices.formatPrice({ cents: prices.parsePrice(text) + feeCents, currency: "GBP" })}`;
}
