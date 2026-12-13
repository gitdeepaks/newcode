export type Currency = "EUR" | "USD";

const SYMBOLS: Record<Currency, string> = { EUR: "€", USD: "$" };

export function formatMoney(cents: number, currency: Currency): string {
  return `${SYMBOLS[currency]}${(cents / 100).toFixed(2)}`;
}
