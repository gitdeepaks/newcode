import { formatPrice } from "../../pricing/format-price";
import { renderLines } from "../../shared/render-lines";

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
  const lines = renderLines(entries, (cents, currency) =>
    formatPrice({ cents, currency }),
  );
  return `Loan\n${lines}`;
}
