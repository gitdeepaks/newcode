import { createCreditCheckout as createCreditCheckoutWithClient } from "./checkout";
import { createPolarClient } from "./client";
import { loadPaymentsConfig } from "./config";
import type { PaymentsConfig, PaymentsService } from "./types";
import {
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
    ingestUsage(input) {
      return ingestUsageWithClient(client, input);
    },
  };
}

export { createCreditCheckout } from "./checkout";
export { createPolarClient } from "./client";
export { loadPaymentsConfig } from "./config";
export type {
  CreateCreditCheckoutInput,
  CreateCreditCheckoutResult,
  CreditBalance,
  GetCreditBalanceInput,
  IngestUsageInput,
  PaymentsConfig,
  PaymentsService,
  UsageMetadata,
} from "./types";
export { getCreditBalance, ingestUsage } from "./usage";
