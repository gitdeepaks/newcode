/** A cost in USD, e.g. `$0.07`. Anything under a cent is `<$0.01`. */
export function formatCost(usd: number): string {
  return usd > 0 && usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`;
}
