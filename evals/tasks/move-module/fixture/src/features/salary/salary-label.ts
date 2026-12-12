import { formatMoney } from "../../utils/money";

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
  const total = formatMoney(subtotal + extras, currency, false);
  return `Salary total ${total}`;
}
