import { createCreditCheckout as createCreditCheckoutWithClient } from "./checkout";
import { createPolarClient } from "./client";
import { loadPaymentsConfig } from "./config";
import type { PaymentsConfig, PaymentsService } from "./types";
import {
  assertHasCredits as assertHasCreditsWithClient,
  canStartGeneration as canStartGenerationWithClient,
  getCreditBalance as getCreditBalanceWithClient,
  ingestUsage as ingestUsageWithClient,
} from "./usage";

export function createPaymentsService(
  config: PaymentsConfig = loadPaymentsConfig(),
): PaymentsService {
  const client = createPolarClient(config);

  return {
    createCreditCheckout(input) {
      return createCreditCheckoutWithClient(client, config, input);
    },
    getCreditBalance(input) {
      return getCreditBalanceWithClient(client, config, input);
    },
    assertHasCredits(input) {
      return assertHasCreditsWithClient(client, config, input);
    },
    canStartGeneration(input) {
      return canStartGenerationWithClient(client, config, input);
    },
    ingestUsage(input) {
      return ingestUsageWithClient(client, input);
    },
  };
}

export { createCreditCheckout } from "./checkout";
export { createPolarClient } from "./client";
export { loadPaymentsConfig } from "./config";
export type {
  AssertHasCreditsInput,
  CanStartGenerationInput,
  CreateCreditCheckoutInput,
  CreateCreditCheckoutResult,
  CreditBalance,
  GetCreditBalanceInput,
  IngestUsageInput,
  IngestUsageResult,
  PaymentsConfig,
  PaymentsService,
  UsageMetadata,
} from "./types";
export { InsufficientCreditsError } from "./types";
export {
  assertHasCredits,
  canStartGeneration,
  getCreditBalance,
  ingestUsage,
} from "./usage";
