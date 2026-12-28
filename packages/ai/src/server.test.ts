import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ModelMessage } from "ai";
import { z } from "zod";
import { type CodingModelId, getCodingModel } from "./models";
import {
  createCodingAgent,
  generateRecommendedNextPrompt,
  getCodingProviderOptions,
  toRecommendedNextPrompt,
  toSessionTitle,
} from "./server";
import {
  anthropicMessage,
  openaiResponse,
  scriptedFetch,
} from "./testing/fake-provider";

// The provider checks for a key before it calls fetch; the fake provider
// never sends it anywhere.
const savedAnthropicKey = process.env.ANTHROPIC_API_KEY;
const savedOpenAIKey = process.env.OPENAI_API_KEY;
beforeAll(() => {
  process.env.OPENAI_API_KEY = "test-key";
  process.env.ANTHROPIC_API_KEY = "test-key";
});
afterAll(() => {
  if (savedOpenAIKey === undefined) {
    delete process.env.OPENAI_API_KEY;
  } else {
    process.env.OPENAI_API_KEY = savedOpenAIKey;
  }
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

describe("the tools a model is sent", () => {
  async function sentTools() {
    const provider = scriptedFetch([() => anthropicMessage()]);
    const agent = createCodingAgent("build", "claude-haiku-5-5", {
      fetch: provider.fetch,
    });
    await agent.generate({ prompt: conversation });
    return z
      .object({
        tools: z.array(z.object({ name: z.string(), input_schema: z.json() })),
      })
      .parse(JSON.parse(provider.requests[0]?.body ?? "{}")).tools;
  }

  test("have no schema boilerplate, which every request would pay for", async () => {
    const sent = JSON.stringify(await sentTools());

    expect(sent).not.toContain("$schema");
    expect(sent).not.toContain(String(Number.MAX_SAFE_INTEGER));
  });

  test("keep what limits their input", async () => {
    const readFile = (await sentTools()).find(
      ({ name }) => name === "read_file",
    );

    expect(readFile?.input_schema).toMatchObject({
      type: "object",
      properties: {
        path: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1 },
      },
      required: ["path"],
      additionalProperties: false,
    });
  });
});

describe("createCodingAgent as a subagent", () => {
  const subagentRequestSchema = anthropicRequestSchema.extend({
    tools: z.array(z.object({ name: z.string() })),
    tool_choice: z.object({ type: z.string() }).optional(),
  });

  async function sentAs(subagent: { isLastRequest: boolean }) {
    const provider = scriptedFetch([() => anthropicMessage()]);
    // Its own tools, whatever mode it is given.
    const agent = createCodingAgent("build", "claude-haiku-5-5", {
      fetch: provider.fetch,
      runsSubagents: true,
      subagent: { agent: "explore", ...subagent },
    });
    await agent.generate({ prompt: conversation });
    return subagentRequestSchema.parse(
      JSON.parse(provider.requests[0]?.body ?? "{}"),
    );
  }

  test("explore is sent only what it may use, and a shorter reply limit", async () => {
    const request = await sentAs({ isLastRequest: false });

    expect(request.tools.map(({ name }) => name)).toEqual([
      "read_file",
      "list_directory",
      "glob",
      "grep",
      "git_status",
      "git_diff",
    ]);
    expect(request.max_tokens).toBe(16_000);
    expect(request.tool_choice?.type).not.toBe("none");
  });

  test("its last request can call nothing, and is told to report", async () => {
    const request = await sentAs({ isLastRequest: true });

    expect(request.tool_choice).toEqual({ type: "none" });
    expect(JSON.stringify(request.messages.at(-1))).toContain(
      "Write your report now",
    );
  });
});

describe("createCodingAgent with a spend limit", () => {
  /** A whole reply that is one tool call, whose input misses its path. */
  function invalidToolCall(stopReason: "tool_use" | "max_tokens") {
    return Response.json({
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5-5",
      content: [{ type: "tool_use", id: "c1", name: "read_file", input: {} }],
      stop_reason: stopReason,
      stop_sequence: null,
      usage: { input_tokens: 5_000, output_tokens: 4_000 },
    });
  }

  async function sentLimits(
    responses: (() => Response)[],
    credits: number,
  ): Promise<number[]> {
    const provider = scriptedFetch(responses);
    const agent = createCodingAgent("build", "claude-sonnet-5-5", {
      fetch: provider.fetch,
      spendLimit: { credits, contextTokens: 5_000 },
    });
    await agent.generate({ prompt: conversation });
    return provider.requests.map(
      ({ body }) => anthropicRequestSchema.parse(JSON.parse(body)).max_tokens,
    );
  }

  test("limits each call to what the ones before it left", async () => {
    // 20 credits buy $0.20. First call: less 5,000 × $2.50/M, at $10/M.
    // It used 5,000 × $2/M + 4,000 × $10/M = $0.05, and the next one sends
    // 9,000 tokens: $0.20 − $0.05 − $0.0225 = $0.1275.
    expect(
      await sentLimits(
        [() => invalidToolCall("tool_use"), () => anthropicMessage()],
        20,
      ),
    ).toEqual([18_750, 12_750]);
  });

  test("stops when the rest won't pay for another call", async () => {
    // 8 credits buy $0.08, of which the first call uses $0.05 and sending
    // the next would take $0.0225: 750 tokens are left for it.
    expect(
      await sentLimits([() => invalidToolCall("tool_use")], 8),
    ).toHaveLength(1);
  });

  test("doesn't try a cut-off tool call again", async () => {
    expect(
      await sentLimits([() => invalidToolCall("max_tokens")], 1_000),
    ).toHaveLength(1);
  });
});

describe("getCodingProviderOptions", () => {
  test("OpenAI models send their reasoning effort", () => {
    expect(getCodingProviderOptions(getCodingModel("gpt-6.2-sol"))).toEqual({
      openai: { reasoningEffort: "medium" },
    });
  });
});

describe("generateRecommendedNextPrompt", () => {
  const session: ModelMessage[] = [
    { role: "user", content: "Change limit to 11 in box.ts" },
    {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "Changed limit to 11 in box.ts and verified it.",
        },
      ],
    },
  ];
  const suggest = (text: string) => {
    const { fetch, requests } = scriptedFetch([() => openaiResponse(text)]);
    const suggested = generateRecommendedNextPrompt({
      messages: session,
      abortSignal: AbortSignal.timeout(5_000),
      fetch,
    });
    return { suggested, requests };
  };

  // Before the session, the model went on with it as the assistant.
  test("asks after the session, for what the user would write", async () => {
    const { suggested, requests } = suggest("Add a test for limit.");

    expect((await suggested).prompt).toBe("Add a test for limit.");
    const { input } = z
      .object({
        input: z.array(
          z.looseObject({ role: z.string(), content: z.unknown() }),
        ),
      })
      .parse(JSON.parse(requests[0]?.body ?? ""));
    expect(input.at(-1)?.role).toBe("user");
    expect(JSON.stringify(input.at(-1))).toContain(
      "Write the user's next message",
    );
  });

  test("drops the last reply, written again", async () => {
    const { suggested } = suggest("Changed limit to 11 in box.ts");

    expect((await suggested).prompt).toBe("");
  });
});

describe("toRecommendedNextPrompt", () => {
  // All of them written by GPT-6 Luna, which thinks in its answer when it
  // can't think before it.
  test.each([
    'We need answer exactly one useful next user prompt under 160 chars based coding convo. Suggest prompt likely ask run tests? Must only prompt text. Maybe "Please run the relevant tests and report whether they pass." Useful next.',
    "Please suggest exactly one useful next user prompt, under 160 characters.",
    "Please suggest exactly one useful next prompt related to box.ts, under 160 characters.",
    "The assistant updated `limit` in `box.ts`. A useful next prompt: **“Verify that `limit` is 11.”**",
    "Suggest: “Please verify that `box.ts` has `limit` set to `11`.”",
    "I’ve already changed `limit` to `11` in `box.ts`.",
    "I’ll check `box.ts` and update `limit` to `11` if needed.",
    "I can’t proceed without reading the current files first.",
    "Read box.ts.\n\nThen confirm that limit is 11.",
    `Please check ${"every file and ".repeat(12)}the tests.`,
  ])("drops what isn't a message the user would send: %s", (text) => {
    expect(toRecommendedNextPrompt({ text, finishReason: "stop" })).toBe("");
  });

  test.each([
    "Please run the relevant tests to verify the `limit` change.",
    "Suggest a better name for `calcTotal`.",
    "Can you show the diff for box.ts?",
    "Change the system prompt so that it asks for JSON.",
    "I want the limit to come from the config instead.",
  ])("keeps a message the user could send: %s", (text) => {
    expect(toRecommendedNextPrompt({ text, finishReason: "stop" })).toBe(text);
  });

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

describe("toSessionTitle", () => {
  test("keeps one short line, without quotes or a full stop", () => {
    expect(
      toSessionTitle({
        text: '"Fix the login redirect."\nBecause it loops.',
        finishReason: "stop",
      }),
    ).toBe("Fix the login redirect");
  });

  test("drops a title cut off, or too long to be one", () => {
    expect(
      toSessionTitle({ text: "Fix the login", finishReason: "length" }),
    ).toBe("");
    expect(
      toSessionTitle({ text: "word ".repeat(30), finishReason: "stop" }),
    ).toBe("");
  });
});
