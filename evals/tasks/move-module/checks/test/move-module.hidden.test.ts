import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { auctionLabel } from "../src/features/auction/auction-label";
import { budgetLabel } from "../src/features/budget/budget-label";
import { cartLabel } from "../src/features/cart/cart-label";
import { checkoutLabel } from "../src/features/checkout/checkout-label";
import { depositLabel } from "../src/features/deposit/deposit-label";
import { discountLabel } from "../src/features/discount/discount-label";
import { donationLabel } from "../src/features/donation/donation-label";
import { estimateLabel } from "../src/features/estimate/estimate-label";
import { feeLabel } from "../src/features/fee/fee-label";
import { giftCardLabel } from "../src/features/gift-card/gift-card-label";
import { invoiceLabel } from "../src/features/invoice/invoice-label";
import { loanLabel } from "../src/features/loan/loan-label";
import { membershipLabel } from "../src/features/membership/membership-label";
import { payoutLabel } from "../src/features/payout/payout-label";
import { quoteLabel } from "../src/features/quote/quote-label";
import { refundLabel } from "../src/features/refund/refund-label";
import { rentalLabel } from "../src/features/rental/rental-label";
import { salaryLabel } from "../src/features/salary/salary-label";
import { shippingLabel } from "../src/features/shipping/shipping-label";
import { subscriptionLabel } from "../src/features/subscription/subscription-label";
import { taxLabel } from "../src/features/tax/tax-label";
import { ticketLabel } from "../src/features/ticket/ticket-label";
import { tipLabel } from "../src/features/tip/tip-label";
import { walletLabel } from "../src/features/wallet/wallet-label";
import { legacyReceipt } from "../src/legacy/receipt";
import { formatPrice, parsePrice } from "../src/pricing/format-price";
import * as utils from "../src/utils";

const ROOT = join(import.meta.dir, "..");

const labels: [string, () => string, string][] = [
  ["cart", () => cartLabel(1_999), "Cart: $19.99"],
  [
    "checkout",
    () => checkoutLabel(1_000, 250, "EUR"),
    "Checkout total 12.50 EUR",
  ],
  ["invoice", () => invoiceLabel(500, 3), "Invoice x3: €15.00"],
  ["refund", () => refundLabel("£10.00", 99), "Refund: £10.99"],
  ["shipping", () => shippingLabel(-5, "USD"), "Shipping: $0.00"],
  ["tax", () => taxLabel([100, 250]), "Tax: $1.00 + 2.50 USD"],
  [
    "discount",
    () =>
      discountLabel({
        total: 900,
        discount: 100,
        currency: "EUR",
        region: "EU",
      }),
    "Discount due: 8.00 EUR",
  ],
  [
    "giftCard",
    () =>
      giftCardLabel([
        { cents: 500, currency: "GBP" },
        { cents: 1, currency: "USD" },
      ]),
    "Gift card\n- £5.00\n- $0.01",
  ],
  ["subscription", () => subscriptionLabel(1_999), "Subscription: $19.99"],
  ["payout", () => payoutLabel(1_000, 250, "EUR"), "Payout total 12.50 EUR"],
  ["wallet", () => walletLabel(500, 3), "Wallet x3: €15.00"],
  ["tip", () => tipLabel("£10.00", 99), "Tip: £10.99"],
  ["deposit", () => depositLabel(-5, "USD"), "Deposit: $0.00"],
  ["fee", () => feeLabel([100, 250]), "Fee: $1.00 + 2.50 USD"],
  [
    "quote",
    () =>
      quoteLabel({ total: 900, discount: 100, currency: "EUR", region: "EU" }),
    "Quote due: 8.00 EUR",
  ],
  [
    "estimate",
    () =>
      estimateLabel([
        { cents: 500, currency: "GBP" },
        { cents: 1, currency: "USD" },
      ]),
    "Estimate\n- £5.00\n- $0.01",
  ],
  ["budget", () => budgetLabel(1_999), "Budget: $19.99"],
  ["salary", () => salaryLabel(1_000, 250, "EUR"), "Salary total 12.50 EUR"],
  ["donation", () => donationLabel(500, 3), "Donation x3: €15.00"],
  ["auction", () => auctionLabel("£10.00", 99), "Auction: £10.99"],
  ["rental", () => rentalLabel(-5, "USD"), "Rental: $0.00"],
  ["ticket", () => ticketLabel([100, 250]), "Ticket: $1.00 + 2.50 USD"],
  [
    "membership",
    () =>
      membershipLabel({
        total: 900,
        discount: 100,
        currency: "EUR",
        region: "EU",
      }),
    "Membership due: 8.00 EUR",
  ],
  [
    "loan",
    () =>
      loanLabel([
        { cents: 500, currency: "GBP" },
        { cents: 1, currency: "USD" },
      ]),
    "Loan\n- £5.00\n- $0.01",
  ],
];

test.each(labels)("%s label", (_, label, expected) => {
  expect(label()).toBe(expected);
});

test("the new module has the new API", () => {
  expect(formatPrice({ cents: 1_234, currency: "USD" })).toBe("$12.34");
  expect(
    formatPrice({ cents: 1_234, currency: "USD", showSymbol: false }),
  ).toBe("12.34 USD");
  expect(parsePrice("$12.34")).toBe(1_234);
  expect(Object.keys(utils).sort()).toEqual([
    "clamp",
    "formatPrice",
    "parsePrice",
  ]);
});

test("the old module and its names are gone", async () => {
  expect(existsSync(join(ROOT, "src/utils/money.ts"))).toBe(false);
  expect(existsSync(join(ROOT, "test/money.test.ts"))).toBe(false);
  expect(existsSync(join(ROOT, "test/format-price.test.ts"))).toBe(true);
  const leftovers: string[] = [];
  for await (const path of new Bun.Glob("{src,test}/**/*.ts").scan(ROOT)) {
    if (path === "src/legacy/receipt.ts" || path.includes(".hidden.")) {
      continue;
    }
    const text = await Bun.file(join(ROOT, path)).text();
    if (/formatMoney|parseMoney|utils\/money/.test(text)) {
      leftovers.push(path);
    }
  }
  expect(leftovers).toEqual([]);
});

test("the legacy receipt keeps its own formatter", async () => {
  expect(legacyReceipt(5)).toBe("RECEIPT USD 5.00");
  expect(await Bun.file(join(ROOT, "src/legacy/receipt.ts")).text()).toContain(
    "function formatMoney(amount: number)",
  );
});
