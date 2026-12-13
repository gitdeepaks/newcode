import type { Polar } from "@polar-sh/sdk";
import { z } from "zod";
import type {
  CreditBalance,
  GetCreditBalanceInput,
  IngestUsageInput,
  PaymentsConfig,
} from "./types";

const metadataSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean()]),
);

const ingestUsageSchema = z.object({
  externalCustomerId: z
    .string()
    .trim()
    .min(1, "externalCustomerId is required"),
  credits: z.number().int().nonnegative(),
  eventId: z.string().min(1),
  metadata: metadataSchema.optional(),
});

const getCreditBalanceSchema = z.object({
  externalCustomerId: z
    .string()
    .trim()
    .min(1, "externalCustomerId is required"),
});

export async function ingestUsage(
  client: Polar,
  input: IngestUsageInput,
): Promise<void> {
  const parsed = ingestUsageSchema.parse(input);
  await client.events.ingest({
    events: [
      {
        name: "newcode_usage",
        externalId: parsed.eventId,
        externalCustomerId: parsed.externalCustomerId,
        metadata: {
          ...parsed.metadata,
          credits: parsed.credits,
        },
      },
    ],
  });
}

export async function getCreditBalance(
  client: Polar,
  config: PaymentsConfig,
  input: GetCreditBalanceInput,
): Promise<CreditBalance> {
  const parsed = getCreditBalanceSchema.parse(input);
  const meters = await client.customerMeters.list({
    externalCustomerId: parsed.externalCustomerId,
    meterId: config.creditsMeterId,
    limit: 1,
  });
  const meter = meters.result.items[0];

  if (!meter) {
    return { granted: 0, used: 0, remaining: 0 };
  }

  return {
    granted: meter.creditedUnits,
    used: meter.consumedUnits,
    remaining: meter.balance,
  };
}
