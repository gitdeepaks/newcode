import { describe, expect, test } from "bun:test";
import {
  availableCodingModelIdSchema,
  availableCodingModels,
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

  test("only Anthropic models need explicit cache breakpoints", () => {
    for (const model of allModels) {
      expect(model.capabilities.promptCache).toBe(
        model.provider === "anthropic",
      );
    }
  });
});

describe("flat billing guardrail, until per-token billing (Day 5)", () => {
  // Budget × cache-write price + 128,000 × output price, at $0.02 a credit.
  // GPT-6.2 Sol: 120,000 × $2.50/M + 128,000 × $10/M = $1.58 = 79 credits.
  test.each<{ id: CodingModelId; credits: number }>([
    { id: "gpt-6.2-sol", credits: 79 },
    { id: "gpt-6.3-astra", credits: 316 },
    { id: "gpt-6.1-terra", credits: 40 },
    { id: "gpt-6-luna", credits: 4 },
    { id: "claude-sonnet-5-5", credits: 79 },
    { id: "claude-opus-5-5", credits: 158 },
    { id: "claude-haiku-5-5", credits: 4 },
  ])("$id's minimum covers its dearest call", ({ id, credits }) => {
    expect(getCodingModel(id).creditCost.minimumCredits).toBe(credits);
  });

  test("the dearest models can't be picked or requested", () => {
    const ids = availableCodingModels.map((model) => model.id);
    const dearest: CodingModelId[] = ["gpt-6.3-astra", "claude-opus-5-5"];
    for (const id of dearest) {
      expect(ids).not.toContain(id);
      expect(availableCodingModelIdSchema.safeParse(id).success).toBe(false);
    }
    expect(availableCodingModelIdSchema.parse("gpt-6.2-sol")).toBe(
      "gpt-6.2-sol",
    );
  });
});

describe("savedCodingModelIdSchema", () => {
  test.each<{ saved: string; loaded: CodingModelId }>([
    { saved: "claude-sonnet-4-6", loaded: "claude-sonnet-5-5" },
    { saved: "claude-haiku-4-5", loaded: "claude-haiku-5-5" },
    { saved: "gpt-5.5", loaded: "gpt-6.2-sol" },
    { saved: "gpt-5.5-pro", loaded: "gpt-6.2-sol" },
    { saved: "gpt-6.3-astra", loaded: "gpt-6.2-sol" },
    { saved: "claude-opus-5-5", loaded: "claude-sonnet-5-5" },
    { saved: "gpt-6-luna", loaded: "gpt-6-luna" },
  ])("a saved $saved loads as $loaded", ({ saved, loaded }) => {
    expect(savedCodingModelIdSchema.parse(saved)).toBe(loaded);
  });

  test("rejects a model it has never heard of", () => {
    expect(savedCodingModelIdSchema.safeParse("llama-9").success).toBe(false);
  });
});
