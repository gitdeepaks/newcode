import { formatPrice } from "../../pricing/format-price";

export type BudgetEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validBudgetEntries(entries: BudgetEntry[]): BudgetEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function budgetLabel(cents: number): string {
  return `Budget: ${formatPrice({ cents, currency: "USD" })}`;
}
