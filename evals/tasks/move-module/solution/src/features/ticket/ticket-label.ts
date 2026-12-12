import { formatPrice } from "../../pricing/format-price";

export type TicketEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validTicketEntries(entries: TicketEntry[]): TicketEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function ticketLabel(amounts: number[]): string {
  const parts = amounts.map((cents, index) =>
    formatPrice({ cents, currency: "USD", showSymbol: index === 0 }),
  );
  return `Ticket: ${parts.join(" + ")}`;
}
