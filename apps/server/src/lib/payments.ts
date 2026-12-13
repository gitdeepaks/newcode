import { createPaymentsService, type PaymentsService } from "@newcode/payments";

let paymentsService: PaymentsService | undefined;

export function getPaymentsService(): PaymentsService {
  paymentsService ??= createPaymentsService();
  return paymentsService;
}

/** Tests put a stand-in for Polar here. */
export function setPaymentsService(service: PaymentsService): void {
  paymentsService = service;
}
