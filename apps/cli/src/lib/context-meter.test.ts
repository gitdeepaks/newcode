import { describe, expect, test } from "bun:test";
import { contextMeterView } from "./context-meter";

describe("contextMeterView", () => {
  test("shows the share of the model's budget, tokens and session cost", () => {
    // Haiku's budget is 80,000: 45,700 is 57.1% of it.
    expect(
      contextMeterView(
        { contextTokens: 45_700, sessionCostUsd: 0.0712 },
        "claude-haiku-5-5",
      ),
    ).toEqual({
      context: "ctx 57%",
      tokens: "45.7k tok",
      cost: "$0.07",
      nearlyFull: false,
    });
  });

  test("the same tokens are a smaller share of a bigger budget", () => {
    // Sonnet's budget is 120,000: 45,700 is 38.1% of it.
    expect(
      contextMeterView(
        { contextTokens: 45_700, sessionCostUsd: 0 },
        "claude-sonnet-5-5",
      ),
    ).toMatchObject({ context: "ctx 38%", cost: "$0.00" });
  });

  test("warns from 80% and doesn't round a small cost to nothing", () => {
    expect(
      contextMeterView(
        { contextTokens: 96_000, sessionCostUsd: 0.0004 },
        "claude-sonnet-5-5",
      ),
    ).toMatchObject({ context: "ctx 80%", cost: "<$0.01", nearlyFull: true });
  });

  test("shows small token counts in full", () => {
    expect(
      contextMeterView(
        { contextTokens: 950, sessionCostUsd: 0 },
        "claude-sonnet-5-5",
      ).tokens,
    ).toBe("950 tok");
  });
});
