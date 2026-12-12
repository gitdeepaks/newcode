import { renderLines } from "../../shared/render-lines";
import { formatMoney } from "../../utils/money";

export type GiftCardEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validGiftCardEntries(
  entries: GiftCardEntry[],
): GiftCardEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function giftCardLabel(
  entries: { cents: number; currency: string }[],
): string {
  const lines = renderLines(entries, formatMoney);
  return `Gift card\n${lines}`;
}
