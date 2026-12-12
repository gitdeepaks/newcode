import { formatPrice } from "../../pricing/format-price";

export type FeeEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validFeeEntries(entries: FeeEntry[]): FeeEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function feeLabel(amounts: number[]): string {
  const parts = amounts.map((cents, index) =>
    formatPrice({ cents, currency: "USD", showSymbol: index === 0 }),
  );
  return `Fee: ${parts.join(" + ")}`;
}
