import { formatMoney } from "../../utils/money";

export type TaxEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validTaxEntries(entries: TaxEntry[]): TaxEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function taxLabel(amounts: number[]): string {
  const parts = amounts.map((cents, index) =>
    formatMoney(cents, "USD", index === 0),
  );
  return `Tax: ${parts.join(" + ")}`;
}
