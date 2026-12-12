import { clamp, formatPrice } from "../../utils";

export type RentalEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validRentalEntries(entries: RentalEntry[]): RentalEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function rentalLabel(raw: number, currency: string): string {
  const cents = clamp(raw, 0, 1_000_000);
  return `Rental: ${formatPrice({ cents, currency })}`;
}
