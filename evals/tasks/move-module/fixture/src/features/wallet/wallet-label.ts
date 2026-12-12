import { formatMoney as display } from "../../utils/money";

export type WalletEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validWalletEntries(entries: WalletEntry[]): WalletEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function walletLabel(cents: number, quantity: number): string {
  return `Wallet x${quantity}: ${display(cents * quantity, "EUR")}`;
}
