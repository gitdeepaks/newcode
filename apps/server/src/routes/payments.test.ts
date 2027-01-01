import { afterEach, beforeEach, expect, test } from "bun:test";
import { startTestDatabase } from "@newcode/db/testing";
import type { CreateCreditCheckoutInput } from "@newcode/payments";
import { Hono } from "hono";
import { setPaymentsService } from "../lib/payments";
import type { AuthVariables } from "../middleware/auth";
import { createFakePolar } from "../testing/fake-polar";

await startTestDatabase();
const { paymentRedirectRoutes, paymentRoutes } = await import("./payments");

const NAMES = ["APP_URL", "RAILWAY_PUBLIC_DOMAIN", "RAILWAY_PROJECT_ID"];
const before = NAMES.map((name) => [name, process.env[name]] as const);
let checkouts: CreateCreditCheckoutInput[] = [];

beforeEach(() => {
  for (const name of NAMES) delete process.env[name];
  checkouts = [];
  setPaymentsService({
    ...createFakePolar(0).service,
    async createCreditCheckout(input) {
      checkouts.push(input);
      return { id: "checkout_1", url: "https://polar.example.invalid/1" };
    },
  });
});

afterEach(() => {
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const app = new Hono<AuthVariables>()
  .use("*", async (c, next) => {
    c.set("userId", "user_asha");
    await next();
  })
  .route("/payments", paymentRedirectRoutes)
  .route("/payments", paymentRoutes);

function checkout() {
  return app.request("http://evil.example.invalid/payments/checkout", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "evil.example.invalid",
      "x-forwarded-host": "evil.example.invalid",
    },
    body: "{}",
  });
}

test("after paying, the browser comes back to the server's public address", async () => {
  process.env.APP_URL = "http://localhost:3000";
  process.env.RAILWAY_PUBLIC_DOMAIN = "newcode.example.com";

  const response = await checkout();

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    id: "checkout_1",
    url: "https://polar.example.invalid/1",
  });
  expect(checkouts).toEqual([
    {
      externalCustomerId: "user_asha",
      successUrl: "https://newcode.example.com/payments/checkout/success",
      cancelUrl: "https://newcode.example.com/payments/checkout/cancel",
    },
  ]);
});

test("a server that doesn't know its public address takes no payment, and says why", async () => {
  process.env.APP_URL = "http://localhost:3000";
  process.env.RAILWAY_PROJECT_ID = "project";

  const response = await checkout();

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "no_public_address",
    message:
      "This server doesn't know its public address, so nobody could come back from a payment. Set APP_URL.",
  });
  expect(checkouts).toEqual([]);
});

test.each([
  ["success", "Payment received", "/usage"],
  ["cancel", "No payment was made", "/upgrade"],
])("the page after %s says what to do next", async (page, title, command) => {
  const response = await app.request(`/payments/checkout/${page}`);

  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/html");
  const html = await response.text();
  expect(html).toContain(`<h1>${title}</h1>`);
  expect(html).toContain("newcode");
  expect(html).toContain(`<code>${command}</code>`);
});
