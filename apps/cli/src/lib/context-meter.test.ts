import { describe, expect, test } from "bun:test";
import { contextMeterView } from "./context-meter";

describe("contextMeterView", () => {
  test("shows the share of the model's budget, tokens and session credits", () => {
    // Haiku's budget is 80,000: 45,700 is 57.1% of it.
    expect(
      contextMeterView(
        { contextTokens: 45_700, sessionCredits: 12 },
        "claude-haiku-5-5",
      ),
    ).toEqual({
      context: "ctx 57%",
      tokens: "45.7k tok",
      cost: "12 credits",
      nearlyFull: false,
    });
  });

  test("the same tokens are a smaller share of a bigger budget", () => {
    // Sonnet's budget is 120,000: 45,700 is 38.1% of it.
    expect(
      contextMeterView(
        { contextTokens: 45_700, sessionCredits: 0 },
        "claude-sonnet-5-5",
      ),
    ).toMatchObject({ context: "ctx 38%", cost: "0 credits" });
  });

  test("warns from 80%", () => {
    expect(
      contextMeterView(
        { contextTokens: 96_000, sessionCredits: 1 },
        "claude-sonnet-5-5",
      ),
    ).toMatchObject({ context: "ctx 80%", cost: "1 credit", nearlyFull: true });
  });

  test("has no cost for a session from before credits were counted", () => {
    expect(
      contextMeterView({ contextTokens: 950 }, "claude-sonnet-5-5").cost,
    ).toBeNull();
  });

  test("shows small token counts in full", () => {
    expect(
      contextMeterView(
        { contextTokens: 950, sessionCredits: 0 },
        "claude-sonnet-5-5",
      ).tokens,
    ).toBe("950 tok");
  });
});
