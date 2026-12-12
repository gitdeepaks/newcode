import * as money from "../../utils/money";

export type TipEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validTipEntries(entries: TipEntry[]): TipEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function tipLabel(text: string, feeCents: number): string {
  return `Tip: ${money.formatMoney(money.parseMoney(text) + feeCents, "GBP")}`;
}
