import { formatPrice as display } from "../../pricing/format-price";

export type DonationEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validDonationEntries(
  entries: DonationEntry[],
): DonationEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function donationLabel(cents: number, quantity: number): string {
  return `Donation x${quantity}: ${display({ cents: cents * quantity, currency: "EUR" })}`;
}
