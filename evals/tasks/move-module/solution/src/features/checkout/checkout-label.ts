import { formatPrice } from "../../pricing/format-price";

export type CheckoutEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validCheckoutEntries(
  entries: CheckoutEntry[],
): CheckoutEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function checkoutLabel(
  subtotal: number,
  extras: number,
  currency: string,
): string {
  const total = formatPrice({
    cents: subtotal + extras,
    currency,
    showSymbol: false,
  });
  return `Checkout total ${total}`;
}
