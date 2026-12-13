export type PaymentsConfig = {
  accessToken: string;
  server: "sandbox" | "production";
  productId: string;
  creditsMeterId: string;
};

export type CreateCreditCheckoutInput = {
  externalCustomerId: string;
  successUrl: string;
  cancelUrl?: string;
};

export type CreateCreditCheckoutResult = {
  id: string;
  url: string;
};

export type UsageMetadata = Record<string, string | number | boolean>;

export type IngestUsageInput = {
  externalCustomerId: string;
  /** Zero for usage too small for a credit, reported for its cost. */
  credits: number;
  /** Polar counts an event id once, so sending it again is safe. */
  eventId: string;
  metadata?: UsageMetadata;
};

export type GetCreditBalanceInput = {
  externalCustomerId: string;
};

export type CreditBalance = {
  granted: number;
  used: number;
  remaining: number;
};

export type PaymentsService = {
  createCreditCheckout(
    input: CreateCreditCheckoutInput,
  ): Promise<CreateCreditCheckoutResult>;
  getCreditBalance(input: GetCreditBalanceInput): Promise<CreditBalance>;
  ingestUsage(input: IngestUsageInput): Promise<void>;
};
