import { formatPrice } from "../../pricing/format-price";

export type DiscountEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validDiscountEntries(
  entries: DiscountEntry[],
): DiscountEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function discountLabel(order: {
  total: number;
  discount: number;
  currency: string;
  region: string;
}): string {
  const due = formatPrice({
    cents: Math.max(0, order.total - order.discount),
    currency: order.currency,
    showSymbol: order.region !== "EU",
  });
  return `Discount due: ${due}`;
}
