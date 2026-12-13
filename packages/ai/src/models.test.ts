import { describe, expect, test } from "bun:test";
import {
  type CodingModelId,
  codingModelIds,
  codingModelSchema,
  getCodingModel,
  savedCodingModelIdSchema,
} from "./models";

const allModels = codingModelIds.map(getCodingModel);

describe("the model registry", () => {
  test.each(allModels)("$id matches the registry schema", (model) => {
    expect(codingModelSchema.safeParse(model).success).toBe(true);
  });

  test.each(allModels)(
    "$id calls its own model, not an alias (C4)",
    (model) => {
      // A dated snapshot of the same model is fine; a different model is not.
      expect(model.apiModelId.startsWith(model.id)).toBe(true);
    },
  );

  test.each(allModels)(
    "$id has a default effort exactly when it can reason",
    (model) => {
      expect(model.defaultReasoningEffort !== null).toBe(
        model.capabilities.reasoning,
      );
    },
  );

  test.each(allModels)(
    "$id fits its output limit inside its context window",
    (model) => {
      expect(model.limits.maxOutputTokens).toBeLessThan(
        model.limits.contextTokens,
      );
    },
  );

  test.each(allModels)("$id is sold at half margin", (model) => {
    expect(model.creditCost.targetGrossMargin).toBe(0.5);
  });

  test("only Anthropic models need explicit cache breakpoints", () => {
    for (const model of allModels) {
      expect(model.capabilities.promptCache).toBe(
        model.provider === "anthropic",
      );
    }
  });
});

describe("savedCodingModelIdSchema", () => {
  test.each<{ saved: string; loaded: CodingModelId }>([
    { saved: "claude-sonnet-4-6", loaded: "claude-sonnet-5-5" },
    { saved: "claude-haiku-4-5", loaded: "claude-haiku-5-5" },
    { saved: "gpt-5.5", loaded: "gpt-6.2-sol" },
    { saved: "gpt-5.5-pro", loaded: "gpt-6.3-astra" },
    { saved: "claude-opus-5-5", loaded: "claude-opus-5-5" },
    { saved: "gpt-6-luna", loaded: "gpt-6-luna" },
  ])("a saved $saved loads as $loaded", ({ saved, loaded }) => {
    expect(savedCodingModelIdSchema.parse(saved)).toBe(loaded);
  });

  test("rejects a model it has never heard of", () => {
    expect(savedCodingModelIdSchema.safeParse("llama-9").success).toBe(false);
  });
});
