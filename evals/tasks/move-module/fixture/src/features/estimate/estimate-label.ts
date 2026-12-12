import { renderLines } from "../../shared/render-lines";
import { formatMoney } from "../../utils/money";

export type EstimateEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validEstimateEntries(
  entries: EstimateEntry[],
): EstimateEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function estimateLabel(
  entries: { cents: number; currency: string }[],
): string {
  const lines = renderLines(entries, formatMoney);
  return `Estimate\n${lines}`;
}
