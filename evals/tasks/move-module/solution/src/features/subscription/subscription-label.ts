import { formatPrice } from "../../pricing/format-price";

export type SubscriptionEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validSubscriptionEntries(
  entries: SubscriptionEntry[],
): SubscriptionEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function subscriptionLabel(cents: number): string {
  return `Subscription: ${formatPrice({ cents, currency: "USD" })}`;
}
