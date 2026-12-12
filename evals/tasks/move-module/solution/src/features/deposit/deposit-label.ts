import { clamp, formatPrice } from "../../utils";

export type DepositEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validDepositEntries(entries: DepositEntry[]): DepositEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function depositLabel(raw: number, currency: string): string {
  const cents = clamp(raw, 0, 1_000_000);
  return `Deposit: ${formatPrice({ cents, currency })}`;
}
