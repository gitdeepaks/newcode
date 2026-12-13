import type { IngestUsageInput, PaymentsService } from "@newcode/payments";

/**
 * A stand-in for Polar: a credit balance that usage events draw down. Like
 * the real one, it counts an event id once.
 */
export function createFakePolar(grantedCredits: number) {
  const events: IngestUsageInput[] = [];
  let granted = grantedCredits;
  let down = false;

  const service: PaymentsService = {
    async createCreditCheckout() {
      throw new Error("not scripted");
    },
    async getCreditBalance() {
      const used = events.reduce((sum, event) => sum + event.credits, 0);
      return { granted, used, remaining: granted - used };
    },
    async ingestUsage(input) {
      if (down) {
        throw new Error("Polar is down");
      }
      if (events.every((event) => event.eventId !== input.eventId)) {
        events.push(input);
      }
    },
  };

  return {
    service,
    events,
    setGranted(credits: number) {
      granted = credits;
    },
    setDown(isDown: boolean) {
      down = isDown;
    },
  };
}
