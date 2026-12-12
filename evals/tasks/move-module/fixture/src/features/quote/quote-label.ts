import { formatMoney } from "../../utils/money";

export type QuoteEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validQuoteEntries(entries: QuoteEntry[]): QuoteEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function quoteLabel(order: {
  total: number;
  discount: number;
  currency: string;
  region: string;
}): string {
  const due = formatMoney(
    Math.max(0, order.total - order.discount),
    order.currency,
    order.region !== "EU",
  );
  return `Quote due: ${due}`;
}
