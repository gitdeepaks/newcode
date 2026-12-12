import { formatPrice } from "../../pricing/format-price";

export type MembershipEntry = {
  id: string;
  cents: number;
  currency: string;
};

/** Entries with an id and a whole number of cents. */
export function validMembershipEntries(
  entries: MembershipEntry[],
): MembershipEntry[] {
  return entries.filter(
    (entry) => entry.id !== "" && Number.isInteger(entry.cents),
  );
}

export function membershipLabel(order: {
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
  return `Membership due: ${due}`;
}
