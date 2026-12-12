import { describe, expect, test } from "bun:test";
import { availableCodingModels, codingModelSchema } from "./models";

describe("availableCodingModels", () => {
  test.each(availableCodingModels)(
    "$id matches the registry schema",
    (model) => {
      expect(codingModelSchema.safeParse(model).success).toBe(true);
    },
  );

  test.each(availableCodingModels)(
    "$id calls its own model, not an alias (C4)",
    (model) => {
      // A dated snapshot of the same model is fine; a different model is not.
      expect(model.apiModelId.startsWith(model.id)).toBe(true);
    },
  );

  test.each(availableCodingModels)(
    "$id has a default effort exactly when it can reason",
    (model) => {
      expect(model.defaultReasoningEffort !== null).toBe(
        model.capabilities.reasoning,
      );
    },
  );

  test.each(availableCodingModels)(
    "$id fits its output limit inside its context window",
    (model) => {
      expect(model.limits.maxOutputTokens).toBeLessThan(
        model.limits.contextTokens,
      );
    },
  );

  test("only Anthropic models need explicit cache breakpoints", () => {
    for (const model of availableCodingModels) {
      expect(model.capabilities.promptCache).toBe(
        model.provider === "anthropic",
      );
    }
  });
});
