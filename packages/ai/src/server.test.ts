import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { z } from "zod";
import { type CodingModelId, getCodingModel } from "./models";
import {
  createCodingAgent,
  getCodingProviderOptions,
  toRecommendedNextPrompt,
} from "./server";
import { anthropicMessage, scriptedFetch } from "./testing/fake-provider";

// The provider checks for a key before it calls fetch; the fake provider
// never sends it anywhere.
const savedAnthropicKey = process.env.ANTHROPIC_API_KEY;
beforeAll(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
});
afterAll(() => {
  if (savedAnthropicKey === undefined) {
    delete process.env.ANTHROPIC_API_KEY;
  } else {
    process.env.ANTHROPIC_API_KEY = savedAnthropicKey;
  }
});

const cacheControlSchema = z.object({ type: z.literal("ephemeral") });
const contentBlockSchema = z.looseObject({
  type: z.string(),
  cache_control: cacheControlSchema.optional(),
});
/** The parts of an Anthropic Messages request these tests check. */
const anthropicRequestSchema = z.looseObject({
  model: z.string(),
  max_tokens: z.number(),
  thinking: z.looseObject({ type: z.string() }).optional(),
  output_config: z.object({ effort: z.string() }).optional(),
  system: z.array(contentBlockSchema),
  messages: z.array(
    z.object({ role: z.string(), content: z.array(contentBlockSchema) }),
  ),
});

const conversation: ModelMessage[] = [
  { role: "user", content: "Rename calcTotal" },
  { role: "assistant", content: "Which files?" },
  { role: "user", content: "All of them" },
];

async function sentRequest(modelId: CodingModelId) {
  const provider = scriptedFetch([() => anthropicMessage()]);
  const agent = createCodingAgent("build", modelId, { fetch: provider.fetch });
  await agent.generate({ prompt: conversation });
  return anthropicRequestSchema.parse(
    JSON.parse(provider.requests[0]?.body ?? "{}"),
  );
}

describe("createCodingAgent request to Anthropic", () => {
  test("calls the real model id with the model's own output limit (C2, C4)", async () => {
    const request = await sentRequest("claude-haiku-5-5");

    expect(request.model).toBe("claude-haiku-5-5");
    expect(request.max_tokens).toBe(128_000);
  });

  test("asks for visible adaptive thinking that survives edited history", async () => {
    const request = await sentRequest("claude-sonnet-5-5");

    expect(request.max_tokens).toBe(128_000);
    expect(request.thinking).toEqual({
      type: "adaptive",
      display: "summarized",
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    });
    expect(request.output_config).toEqual({ effort: "medium" });
  });

  test("caches the system prompt and the last message, nothing else", async () => {
    const request = await sentRequest("claude-sonnet-5-5");

    const cached = (blocks: ReadonlyArray<{ cache_control?: unknown }>) =>
      blocks.map((block) => block.cache_control !== undefined);
    expect(cached(request.system)).toEqual([true]);
    expect(request.messages.map((message) => cached(message.content))).toEqual([
      [false],
      [false],
      [true],
    ]);
  });
});

describe("getCodingProviderOptions", () => {
  test("OpenAI models send their reasoning effort", () => {
    expect(getCodingProviderOptions(getCodingModel("gpt-6.2-sol"))).toEqual({
      openai: { reasoningEffort: "medium" },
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
