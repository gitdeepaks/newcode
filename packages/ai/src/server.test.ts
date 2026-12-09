import { describe, expect, test } from "bun:test";
import { toRecommendedNextPrompt } from "./server";

describe("toRecommendedNextPrompt", () => {
  test("returns the trimmed suggestion when the model finished normally", () => {
    expect(
      toRecommendedNextPrompt({
        text: "  Add tests for add() in src/math.ts\n",
        finishReason: "stop",
      }),
    ).toBe("Add tests for add() in src/math.ts");
  });

  test("returns nothing when the token limit cut the suggestion off", () => {
    expect(
      toRecommendedNextPrompt({
        text: "Provide the exact TypeScript type signature of add, plus",
        finishReason: "length",
      }),
    ).toBe("");
  });
});
