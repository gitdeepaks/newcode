import { formatPrice } from "../../pricing/format-price";

export type SalaryEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validSalaryEntries(entries: SalaryEntry[]): SalaryEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function salaryLabel(
  subtotal: number,
  extras: number,
  currency: string,
): string {
  const total = formatPrice({
    cents: subtotal + extras,
    currency,
    showSymbol: false,
  });
  return `Salary total ${total}`;
}
