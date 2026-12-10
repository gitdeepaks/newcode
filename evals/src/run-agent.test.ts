import { describe, expect, test } from "bun:test";
import { readHeaderNumber, retryWaitMs } from "./run-agent";

describe("readHeaderNumber", () => {
  test("reads a numeric header", () => {
    expect(
      readHeaderNumber(
        { "anthropic-ratelimit-input-tokens-remaining": "28500" },
        "anthropic-ratelimit-input-tokens-remaining",
      ),
    ).toBe(28_500);
  });

  test("returns null for a missing or non-numeric header", () => {
    expect(readHeaderNumber({}, "retry-after")).toBeNull();
    expect(readHeaderNumber(undefined, "retry-after")).toBeNull();
    expect(
      readHeaderNumber(
        { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" },
        "retry-after",
      ),
    ).toBeNull();
  });
});

describe("retryWaitMs", () => {
  test("waits for retry-after, capped at two minutes", () => {
    expect(retryWaitMs(12)).toBe(12_000);
    expect(retryWaitMs(600)).toBe(120_000);
  });

  test("waits 30 seconds when there is no retry-after", () => {
    expect(retryWaitMs(null)).toBe(30_000);
  });
});
