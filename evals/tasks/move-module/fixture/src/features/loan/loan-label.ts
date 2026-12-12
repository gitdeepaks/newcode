import { renderLines } from "../../shared/render-lines";
import { formatMoney } from "../../utils/money";

export type LoanEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validLoanEntries(entries: LoanEntry[]): LoanEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function loanLabel(
  entries: { cents: number; currency: string }[],
): string {
  const lines = renderLines(entries, formatMoney);
  return `Loan\n${lines}`;
}
