import type { TokenUsage } from "./usage";

/** What a user pays for one credit: $20 buys 1,000. */
const USD_PER_CREDIT = 0.02;

/**
 * Credits for what model calls cost the provider, rounded up to whole
 * credits. Any use costs at least one; no use costs none.
 *
 * Pass a whole turn's usage, not one call's: rounding each call up would
 * charge a ten-call turn up to ten times too much.
 */
export function creditsForUsage({
  costUsd,
}: Pick<TokenUsage, "costUsd">): number {
  if (costUsd <= 0) {
    return 0;
  }
  // $0.14 / $0.02 is 7.000000000000001 in floating point, not 8 credits.
  const credits = Number((costUsd / USD_PER_CREDIT).toFixed(6));
  return Math.max(1, Math.ceil(credits));
}

/** An amount of credits in words, e.g. `1 credit` or `50 credits`. */
export function formatCredits(credits: number): string {
  return credits === 1 ? "1 credit" : `${credits} credits`;
}
