import { describe, expect, test } from "bun:test";
import { getCodingModel } from "./models";
import { getCodingProviderOptions, toRecommendedNextPrompt } from "./server";

describe("getCodingProviderOptions", () => {
  test("Sonnet 4.6 runs adaptive thinking at high effort (C9)", () => {
    expect(
      getCodingProviderOptions(getCodingModel("claude-sonnet-4-6")),
    ).toEqual({
      anthropic: { thinking: { type: "adaptive" }, effort: "high" },
    });
  });

  test("Haiku 4.5 sends no reasoning options", () => {
    expect(
      getCodingProviderOptions(getCodingModel("claude-haiku-4-5")),
    ).toEqual({});
  });

  test("OpenAI models send their reasoning effort", () => {
    expect(getCodingProviderOptions(getCodingModel("gpt-5.5"))).toEqual({
      openai: { reasoningEffort: "medium" },
    });
    expect(getCodingProviderOptions(getCodingModel("gpt-5.5-pro"))).toEqual({
      openai: { reasoningEffort: "high" },
    });
  });
});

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
