import { roundCents } from "./rounding";

const RATES: Readonly<Record<string, number>> = { DE: 0.19, FR: 0.2, NL: 0.21 };

export function withTax(cents: number, country: string): number {
  return roundCents(cents * (1 + (RATES[country] ?? 0)));
}
