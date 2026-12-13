export type Address = { street: string; city: string; postcode: string };

export function formatAddress({ street, city, postcode }: Address): string {
  return `${street}\n${postcode} ${city}`;
}
