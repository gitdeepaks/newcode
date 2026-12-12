import { formatPrice as display } from "../../pricing/format-price";

export type InvoiceEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validInvoiceEntries(entries: InvoiceEntry[]): InvoiceEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function invoiceLabel(cents: number, quantity: number): string {
  return `Invoice x${quantity}: ${display({ cents: cents * quantity, currency: "EUR" })}`;
}
