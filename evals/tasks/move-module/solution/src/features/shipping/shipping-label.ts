import { clamp, formatPrice } from "../../utils";

export type ShippingEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validShippingEntries(
  entries: ShippingEntry[],
): ShippingEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function shippingLabel(raw: number, currency: string): string {
  const cents = clamp(raw, 0, 1_000_000);
  return `Shipping: ${formatPrice({ cents, currency })}`;
}
