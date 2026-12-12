import { formatMoney } from "../../utils/money";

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
  return `Budget: ${formatMoney(cents, "USD")}`;
}
