const SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
};

/** Formats cents as a price, e.g. `$12.34`, or `12.34 USD` without symbol. */
export function formatPrice({
  cents,
  currency,
  showSymbol = true,
}: {
  cents: number;
  currency: string;
  showSymbol?: boolean;
}): string {
  const amount = (Math.abs(cents) / 100).toFixed(2);
  const sign = cents < 0 ? "-" : "";
  const symbol = SYMBOLS[currency];
  return showSymbol && symbol !== undefined
    ? `${sign}${symbol}${amount}`
    : `${sign}${amount} ${currency}`;
}

/** Reads a price such as `$12.34` back into cents. */
export function parsePrice(text: string): number {
  return Math.round(Number(text.replace(/[^0-9.-]/g, "")) * 100);
}
