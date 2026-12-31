import { describe, expect, test } from "bun:test";
import { generateText, type ModelMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { getCodingModel } from "../models";
import {
  call,
  reply,
  result,
  toolCallIds,
  toolResultIds,
  user,
} from "../testing/messages";
import { getCodingToolsForMode } from "../tools/registry";
import { estimateContextTokens, estimateTokens, shouldCompact } from "./budget";
import { buildModelContext, type Compaction } from "./build-model-context";
import { compactSession } from "./compact-session";

const SONNET = getCodingModel("claude-sonnet-5-5");

const SUMMARY = {
  objective: "Migrate the billing module.",
  requirements: ["Keep the public API unchanged"],
  decisions: ["Use integer cents, not floats"],
  workState: ["src/a.ts migrated and tested"],
  nextMove: "Migrate src/b.ts.",
  relevantFiles: [{ path: "src/b.ts", note: "still uses floats" }],
};

function summarizer(
  text = JSON.stringify(SUMMARY),
  finishReason: "stop" | "length" = "stop",
) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: finishReason, raw: finishReason },
      usage: {
        inputTokens: {
          total: 10_000,
          noCache: 10_000,
          cacheRead: 0,
          cacheWrite: 0,
        },
        outputTokens: { total: 1_000, text: 1_000, reasoning: 0 },
      },
      warnings: [],
    }),
  });
}

/** A user request, then `count` tool round-trips of about `tokens` each. */
function steps(name: string, count: number, tokens: number): ModelMessage[] {
  return Array.from({ length: count }, (_, index) => {
    const id = `${name}-${index + 1}`;
    return [call(id), result(id, "x".repeat(tokens * 4))];
  }).flat();
}

function sentPrompt(model: MockLanguageModelV4): string {
  return JSON.stringify(model.doGenerateCalls.at(-1)?.prompt);
}

describe("compactSession", () => {
  test("summarizes old history and keeps the recent tail", async () => {
    const languageModel = summarizer();
    const messages = [
      user("Migrate billing"),
      ...steps("old", 10, 1_000),
      reply("Halfway there."),
      user("Carry on"),
    ];

    const outcome = await compactSession({
      messages,
      model: SONNET,
      // The tail may hold 2,000 tokens: the prompt, the reply, one step.
      budgetTokens: 12_000,
      languageModel,
    });

    expect(outcome).toMatchObject({
      ok: true,
      compaction: { keepFrom: 19 },
      modelId: "claude-haiku-5-5",
      // Haiku: 10,000 × $0.10/M + 1,000 × $0.50/M.
      usage: { inputTokens: 10_000, outputTokens: 1_000, costUsd: 0.0015 },
    });
    expect(outcome.ok ? outcome.compaction.summary : null).toBe(
      `## Objective
Migrate the billing module.

## Requirements
- Keep the public API unchanged

## Decisions
- Use integer cents, not floats

## Work state
- src/a.ts migrated and tested

## Next move
Migrate src/b.ts.

## Relevant files
- \`src/b.ts\`: still uses floats`,
    );
    expect(sentPrompt(languageModel)).toContain("Migrate billing");
    expect(sentPrompt(languageModel)).not.toContain("Carry on");
  });

  test("a second compaction absorbs the first summary", async () => {
    const languageModel = summarizer();
    const messages = [
      user("Original request"),
      ...steps("first", 10, 1_000),
      ...steps("second", 10, 1_000),
    ];

    const outcome = await compactSession({
      messages,
      model: SONNET,
      previous: { summary: "EARLIER SUMMARY", keepFrom: 21 },
      budgetTokens: 12_000,
      languageModel,
    });

    expect(outcome.ok && outcome.compaction.keepFrom).toBeGreaterThan(21);
    const prompt = sentPrompt(languageModel);
    expect(prompt).toContain("EARLIER SUMMARY");
    expect(prompt).toContain("Original request");
    expect(prompt).not.toContain("first-10");
    expect(prompt).toContain("second-1.ts");
  });

  test("cuts long tool output down before summarizing it", async () => {
    const languageModel = summarizer();

    await compactSession({
      messages: [user("go"), ...steps("big", 4, 20_000)],
      model: SONNET,
      languageModel,
    });

    // Four 80,000-character outputs would be 320,000 characters.
    expect(sentPrompt(languageModel).length).toBeLessThan(15_000);
    expect(sentPrompt(languageModel)).toContain("characters left out");
  });

  test.each([
    { name: "an empty history", messages: [] },
    { name: "a single prompt", messages: [user("x".repeat(900_000))] },
    {
      name: "one huge step after a short prompt",
      messages: [user("go"), ...steps("only", 1, 200_000)],
    },
  ])("has nothing to compact in $name", async ({ messages }) => {
    const languageModel = summarizer();

    expect(
      await compactSession({ messages, model: SONNET, languageModel }),
    ).toEqual({ ok: false, reason: "nothing_to_compact" });
    expect(languageModel.doGenerateCalls).toHaveLength(0);
  });

  test("reports a summary that doesn't match the template as a failure", async () => {
    const outcome = await compactSession({
      messages: [user("go"), ...steps("s", 10, 1_000)],
      model: SONNET,
      budgetTokens: 12_000,
      languageModel: summarizer("Sorry, I can't do that."),
    });

    expect(outcome).toMatchObject({
      ok: false,
      reason: "failed",
      // The model wrote it, so it was paid for.
      cost: { modelId: "claude-haiku-5-5", usage: { costUsd: 0.0015 } },
    });
  });

  test("a summary that was cut off costs what the model wrote", async () => {
    const outcome = await compactSession({
      messages: [user("go"), ...steps("s", 10, 1_000)],
      model: SONNET,
      budgetTokens: 12_000,
      languageModel: summarizer('{"objective": "Migr', "length"),
    });

    expect(outcome).toMatchObject({
      ok: false,
      reason: "failed",
      cost: { usage: { outputTokens: 1_000, costUsd: 0.0015 } },
    });
  });

  test("a model that never answered costs nothing", async () => {
    const outcome = await compactSession({
      messages: [user("go"), ...steps("s", 10, 1_000)],
      model: SONNET,
      budgetTokens: 12_000,
      languageModel: new MockLanguageModelV4({
        doGenerate: () => Promise.reject(new Error("overloaded")),
      }),
    });

    expect(outcome).toMatchObject({ ok: false, reason: "failed", cost: null });
  });
});

test("a 200-step session never outgrows its budget or loses its request (acceptance)", async () => {
  const request = "Rewrite all 200 handlers; never touch src/legacy";
  const budgetTokens = 20_000;
  // The system prompt and tools: in the provider's count, not in ours.
  const overhead = 3_000;
  const promptTokens: number[] = [];
  let callNumber = 0;
  const agentModel = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      callNumber += 1;
      const total = Math.ceil(JSON.stringify(prompt).length / 4) + overhead;
      promptTokens.push(total);
      return {
        content: [
          {
            type: "tool-call",
            toolCallId: `call-${callNumber}`,
            toolName: "read_file",
            input: JSON.stringify({ path: `src/handler-${callNumber}.ts` }),
          },
        ],
        finishReason: { unified: "tool-calls", raw: "tool_use" },
        usage: {
          inputTokens: {
            total,
            noCache: total,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: { total: 50, text: 50, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  const languageModel = summarizer();
  const history: ModelMessage[] = [user(request)];
  let compaction: Compaction | null = null;
  let reportedTokens: number | null = null;
  let compactions = 0;

  for (let step = 1; step <= 200; step += 1) {
    const contextTokens = estimateContextTokens(
      buildModelContext({ messages: history, model: SONNET, compaction }),
      reportedTokens,
    );
    if (shouldCompact({ contextTokens }, SONNET, budgetTokens)) {
      const outcome = await compactSession({
        messages: history,
        model: SONNET,
        previous: compaction,
        budgetTokens,
        languageModel,
      });
      if (outcome.ok) {
        compaction = outcome.compaction;
        compactions += 1;
      }
    }
    const context = buildModelContext({
      messages: history,
      model: SONNET,
      compaction,
      budgetTokens,
    });
    expect(JSON.stringify(context)).toContain(request);
    expect(toolResultIds(context)).toEqual(toolCallIds(context));

    const reply = await generateText({
      model: agentModel,
      messages: context,
      tools: getCodingToolsForMode("build"),
    });
    reportedTokens = reply.usage.totalTokens ?? null;
    history.push(
      ...reply.response.messages,
      result(`call-${step}`, "x".repeat(2_000)),
    );
  }

  expect(callNumber).toBe(200);
  expect(estimateTokens(history)).toBeGreaterThan(100_000);
  expect(Math.max(...promptTokens)).toBeLessThan(budgetTokens);
  // About 500 tokens a step, and each compaction frees about 14,000.
  expect(compactions).toBeGreaterThanOrEqual(5);
  expect(compactions).toBeLessThanOrEqual(12);
});
