import { expect, test } from "bun:test";
import { balanceNotice } from "./balance-notice";

const LOW = "Low balance: replies may be shorter. Top up to continue.";

// With 5,000 tokens sent, Sonnet's longest reply takes 5,000 × $2.50/M +
// 128,000 × $10/M = $1.2925, sold for 129.25 credits; 8,000 tokens take 9.25.
test.each([
  { spendableCredits: 130, notice: null },
  { spendableCredits: 129, notice: LOW },
  { spendableCredits: 10, notice: LOW },
  {
    spendableCredits: 9,
    notice:
      "Not enough credits for Claude Sonnet 5.5. Top up with /upgrade, or switch with /model.",
  },
])("with $spendableCredits credits: $notice", (example) => {
  expect(
    balanceNotice({
      modelId: "claude-sonnet-5-5",
      contextTokens: 5_000,
      spendableCredits: example.spendableCredits,
    }),
  ).toBe(example.notice);
});

test("a balance that limits a dear model can be plenty for a cheap one", () => {
  expect(
    balanceNotice({
      modelId: "claude-haiku-5-5",
      contextTokens: 5_000,
      spendableCredits: 9,
    }),
  ).toBeNull();
});
