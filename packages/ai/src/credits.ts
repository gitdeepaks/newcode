import {
  codingModelIdSchema,
  getCodingModel,
  TARGET_GROSS_MARGIN,
} from "./models";

/** What a user pays for one credit: $20 buys 1,000. */
export const USD_PER_CREDIT = 0.02;

/** What one model's calls cost the provider. */
export type ModelCost = {
  /** A plain string: a stored record can name a model that has since left. */
  modelId: string;
  costUsd: number;
};

/**
 * Credits for what model calls cost the provider, with each model's margin
 * added, rounded up to whole credits. Any use costs at least one; no use
 * costs none.
 *
 * Pass a whole turn's usage, not one call's: rounding each call up would
 * charge a ten-call turn up to ten times too much.
 */
export function creditsForUsage(usage: readonly ModelCost[]): number {
  return Math.ceil(exactCredits(usage));
}

/** The same before rounding up, for what isn't charged by itself. */
export function exactCredits(usage: readonly ModelCost[]): number {
  const priceUsd = usage.reduce(
    (sum, { modelId, costUsd }) => sum + costUsd / (1 - grossMargin(modelId)),
    0,
  );
  if (priceUsd <= 0) {
    return 0;
  }
  // $0.14 / $0.02 is 7.000000000000001 in floating point, not 8 credits. And
  // the least use is still some.
  return Math.max(1e-6, Number((priceUsd / USD_PER_CREDIT).toFixed(6)));
}

/** An amount of credits in words, e.g. `1 credit` or `50 credits`. */
export function formatCredits(credits: number): string {
  return credits === 1 ? "1 credit" : `${credits} credits`;
}

function grossMargin(modelId: string): number {
  const known = codingModelIdSchema.safeParse(modelId);
  return known.success
    ? getCodingModel(known.data).creditCost.targetGrossMargin
    : TARGET_GROSS_MARGIN;
}
