import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { creditBalance } from "../lib/billing";
import {
  paymentCancelledPage,
  paymentReceivedPage,
} from "../lib/payment-pages";
import { getPaymentsService } from "../lib/payments";
import { publicAddress } from "../lib/public-address";
import { recentUsage } from "../lib/usage-report";
import type { AuthVariables } from "../middleware/auth";

const NO_PUBLIC_ADDRESS = {
  error: "no_public_address",
  message:
    "This server doesn't know its public address, so nobody could come back from a payment. Set APP_URL.",
};

const checkoutRequestSchema = z.object({
  successUrl: z.url().optional(),
  cancelUrl: z.url().optional(),
});

export const paymentRoutes = new Hono<AuthVariables>()
  .get("/balance", async (c) => {
    return c.json(await creditBalance(c.get("userId")));
  })
  .get("/usage", async (c) => {
    const userId = c.get("userId");
    const [balance, recent] = await Promise.all([
      creditBalance(userId),
      recentUsage(userId),
    ]);

    return c.json({ ...balance, balance: balance.remaining, recent });
  })
  .post("/checkout", zValidator("json", checkoutRequestSchema), async (c) => {
    const { successUrl, cancelUrl } = c.req.valid("json");
    const address = publicAddress(process.env);
    if (address === null) {
      console.error(NO_PUBLIC_ADDRESS.message);
      return c.json(NO_PUBLIC_ADDRESS, 500);
    }
    const checkout = await getPaymentsService().createCreditCheckout({
      externalCustomerId: c.get("userId"),
      successUrl:
        successUrl ?? new URL("/payments/checkout/success", address).toString(),
      cancelUrl:
        cancelUrl ?? new URL("/payments/checkout/cancel", address).toString(),
    });

    return c.json(checkout, 200);
  });

export const paymentRedirectRoutes = new Hono()
  .get("/checkout/success", (c) => c.html(paymentReceivedPage))
  .get("/checkout/cancel", (c) => c.html(paymentCancelledPage));
