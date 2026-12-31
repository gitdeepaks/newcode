import { afterEach, beforeEach, expect, test } from "bun:test";
import { createPaymentsService, loadPaymentsConfig } from "./index";

const realFetch = globalThis.fetch;
type Asked = { method: string; url: URL; token: string | null; body: unknown };
let asked: Asked[];
/** What Polar answers, one after the other. */
let answers: Response[];

beforeEach(() => {
  asked = [];
  answers = [];
  globalThis.fetch = Object.assign(
    async (...[input, init]: Parameters<typeof fetch>) => {
      const request =
        input instanceof Request
          ? new Request(input, init)
          : new Request(input.toString(), init);
      const body = await request.text();
      asked.push({
        method: request.method,
        url: new URL(request.url),
        token: request.headers.get("authorization"),
        body: body === "" ? null : JSON.parse(body),
      });
      const answer = answers.shift();
      if (answer === undefined) {
        throw new Error("Polar has no answer left");
      }
      return answer;
    },
    { preconnect: realFetch.preconnect },
  );
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ENV = {
  POLAR_ACCESS_TOKEN: "polar_made_up",
  POLAR_PRODUCT_ID: "product_credits",
  POLAR_CREDITS_METER_ID: "meter_credits",
};
const service = (env: NodeJS.ProcessEnv = ENV) =>
  createPaymentsService(loadPaymentsConfig(env));

const AT = "2026-01-01T00:00:00Z";
const CUSTOMER = {
  type: "individual",
  id: "customer_1",
  created_at: AT,
  modified_at: null,
  metadata: {},
  external_id: "user_asha",
  email: "asha@example.invalid",
  email_verified: true,
  name: null,
  billing_name: null,
  billing_address: null,
  tax_id: null,
  organization_id: "org_1",
  deleted_at: null,
  avatar_url: "https://polar.example.invalid/a.png",
};

/** The meters that Polar has of a customer, in its own form. */
const meterList = (
  ...meters: { credited: number; consumed: number; balance: number }[]
) =>
  Response.json({
    items: meters.map(({ credited, consumed, balance }) => ({
      id: "customer_meter_1",
      created_at: AT,
      modified_at: null,
      customer_id: CUSTOMER.id,
      meter_id: ENV.POLAR_CREDITS_METER_ID,
      consumed_units: consumed,
      credited_units: credited,
      balance,
      customer: CUSTOMER,
      meter: {
        id: ENV.POLAR_CREDITS_METER_ID,
        created_at: AT,
        modified_at: null,
        metadata: {},
        name: "Credits",
        unit: "scalar",
        filter: { conjunction: "and", clauses: [] },
        aggregation: { func: "sum", property: "credits" },
        organization_id: "org_1",
      },
    })),
    pagination: { total_count: meters.length, max_page: 1 },
  });

const refusal = (status: number) =>
  Response.json({ detail: "made up" }, { status });

test("the balance is what Polar's meter says", async () => {
  answers = [meterList({ credited: 500, consumed: 120, balance: 380 })];

  expect(
    await service().getCreditBalance({ externalCustomerId: "user_asha" }),
  ).toEqual({ granted: 500, used: 120, remaining: 380 });

  expect(asked).toHaveLength(1);
  expect(asked[0]?.token).toBe("Bearer polar_made_up");
  const query = asked[0]?.url.searchParams;
  expect(query?.get("external_customer_id")).toBe("user_asha");
  expect(query?.get("meter_id")).toBe("meter_credits");
});

test("who has used more than was granted has less than nothing left", async () => {
  answers = [meterList({ credited: 10, consumed: 12, balance: -2 })];
  const balance = await service().getCreditBalance({
    externalCustomerId: "user_asha",
  });
  expect(balance.remaining).toBe(-2);
});

test("who never bought anything has nothing, and that is no error", async () => {
  answers = [meterList()];
  expect(
    await service().getCreditBalance({ externalCustomerId: "user_new" }),
  ).toEqual({ granted: 0, used: 0, remaining: 0 });
});

test("usage goes out as one event, under the id that Polar counts once", async () => {
  answers = [Response.json({ inserted: 1, duplicates: 0 })];

  await service().ingestUsage({
    externalCustomerId: "user_asha",
    credits: 3,
    eventId: "turn_1",
    // The number of credits is newcode's to say, not the metadata's.
    metadata: { model: "gpt-6-luna", credits: 0 },
  });

  expect(asked.map(({ body }) => body)).toEqual([
    {
      events: [
        {
          name: "newcode_usage",
          external_id: "turn_1",
          external_customer_id: "user_asha",
          metadata: { model: "gpt-6-luna", credits: 3 },
        },
      ],
    },
  ]);
});

test.each([
  ["a part of a credit", { credits: 0.5 }],
  ["less than nothing", { credits: -1 }],
  ["no customer", { externalCustomerId: " " }],
  ["no id", { eventId: "" }],
])("usage with %s never reaches Polar", async (_, wrong) => {
  const usage = { externalCustomerId: "user_asha", credits: 1, eventId: "e" };
  await expect(service().ingestUsage({ ...usage, ...wrong })).rejects.toThrow();
  expect(asked).toEqual([]);
});

test("a refusal of Polar is an error, so that the usage is sent again later", async () => {
  answers = [refusal(500)];
  await expect(
    service().ingestUsage({
      externalCustomerId: "user_asha",
      credits: 1,
      eventId: "turn_1",
    }),
  ).rejects.toThrow();
  answers = [refusal(401)];
  await expect(
    service().getCreditBalance({ externalCustomerId: "user_asha" }),
  ).rejects.toThrow();
});

test("a checkout is for the one product, and comes back to newcode", async () => {
  answers = [checkout("https://polar.example.invalid/checkout/1")];

  expect(
    await service().createCreditCheckout({
      externalCustomerId: "user_asha",
      successUrl: "https://newcode.example.invalid/success",
      cancelUrl: "https://newcode.example.invalid/cancel",
    }),
  ).toEqual({
    id: "checkout_1",
    url: "https://polar.example.invalid/checkout/1",
  });
  expect(asked[0]?.body).toMatchObject({
    products: ["product_credits"],
    external_customer_id: "user_asha",
    success_url: "https://newcode.example.invalid/success",
    return_url: "https://newcode.example.invalid/cancel",
  });
});

test("a checkout without a good address to come back to isn't made", async () => {
  await expect(
    service().createCreditCheckout({
      externalCustomerId: "user_asha",
      successUrl: "not a url",
    }),
  ).rejects.toThrow("successUrl");
  expect(asked).toEqual([]);
});

test("without a word about it, it is Polar's sandbox and no real money", async () => {
  for (const [server, host] of [
    [undefined, "sandbox-api.polar.sh"],
    ["production", "api.polar.sh"],
  ] as const) {
    answers = [meterList()];
    await service({
      ...ENV,
      ...(server === undefined ? {} : { POLAR_SERVER: server }),
    }).getCreditBalance({ externalCustomerId: "user_asha" });
    expect(asked.at(-1)?.url.host).toBe(host);
  }
});

test.each(Object.keys(ENV))("without %s it doesn't start", (name) => {
  expect(() => loadPaymentsConfig({ ...ENV, [name]: " " })).toThrow(name);
});

/** An open checkout in Polar's own form, for one that isn't known yet. */
function checkout(url: string): Response {
  const unknown = Object.fromEntries(
    [
      "modified_at",
      "return_url",
      "embed_origin",
      "tax_amount",
      "tax_behavior",
      "active_trial_interval",
      "active_trial_interval_count",
      "trial_end",
      "discount_id",
      "customer_id",
      "customer_name",
      "customer_email",
      "customer_ip_address",
      "customer_billing_name",
      "customer_billing_address",
      "customer_tax_id",
      "trial_interval",
      "trial_interval_count",
      "product_id",
      "product",
      "product_price",
      "product_price_id",
      "prices",
      "discount",
      "subscription_id",
      "attached_custom_fields",
    ].map((name) => [name, null]),
  );
  return Response.json(
    {
      ...unknown,
      id: "checkout_1",
      url,
      created_at: AT,
      expires_at: AT,
      payment_processor: "stripe",
      status: "open",
      client_secret: "made_up",
      success_url: "https://newcode.example.invalid/success",
      amount: 500,
      discount_amount: 0,
      net_amount: 500,
      total_amount: 500,
      currency: "usd",
      allow_trial: false,
      organization_id: "org_1",
      allow_discount_codes: true,
      require_billing_address: false,
      is_discount_applicable: false,
      is_free_product_price: false,
      is_payment_required: true,
      is_payment_setup_required: false,
      is_payment_form_required: true,
      is_business_customer: false,
      payment_processor_metadata: {},
      billing_address_fields: Object.fromEntries(
        ["country", "state", "city", "postal_code", "line1", "line2"].map(
          (field) => [field, "optional"],
        ),
      ),
      metadata: {},
      external_customer_id: "user_asha",
      products: [],
      customer_metadata: {},
    },
    { status: 201 },
  );
}
