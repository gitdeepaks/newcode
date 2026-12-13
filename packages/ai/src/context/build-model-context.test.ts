import { describe, expect, test } from "bun:test";
import { generateText, type ModelMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { checksMessage } from "../checks/note";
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
import { estimateTokens } from "./budget";
import { buildModelContext, PRUNED_TOOL_OUTPUT } from "./build-model-context";

const MODEL = getCodingModel("claude-sonnet-5-5");

/** A user message, `calls` tool round-trips, then an optional reply. */
function turn(
  name: string,
  calls: number,
  outputChars: number,
  withReply = true,
): ModelMessage[] {
  const messages = [user(`${name}: do the thing`)];
  for (let index = 1; index <= calls; index += 1) {
    const id = `${name}-${index}`;
    messages.push(call(id), result(id, `${id} `.repeat(outputChars / 8)));
  }
  if (withReply) {
    messages.push(reply(`${name} done`));
  }
  return messages;
}

function outputOf(message: ModelMessage | undefined): string | null {
  if (message === undefined || message.role !== "tool") {
    return null;
  }
  const part = message.content[0];
  if (part === undefined || part.type !== "tool-result") {
    return null;
  }
  return part.output.type === "text" ? part.output.value : null;
}

/** Every tool result has its call, and every call its result. */
function expectPairedToolCalls(messages: readonly ModelMessage[]) {
  expect(toolResultIds(messages).sort()).toEqual(toolCallIds(messages).sort());
}

describe("buildModelContext", () => {
  test("sends a history under budget unchanged", () => {
    const history = [...turn("a", 3, 400), ...turn("b", 2, 400, false)];

    expect(buildModelContext({ messages: history, model: MODEL })).toEqual(
      history,
    );
  });

  test("a 41-message tool-heavy history keeps message #1 and the last turn verbatim", () => {
    // Earlier outputs of about 500 tokens each, like real file reads.
    const history = [
      ...turn("first", 6, 2_000),
      ...turn("second", 6, 2_000),
      ...turn("third", 3, 2_000),
      ...turn("current", 2, 2_000, false),
    ];
    expect(history).toHaveLength(41);
    const budgetTokens = 7_000;
    expect(estimateTokens(history)).toBeGreaterThan(budgetTokens);

    const context = buildModelContext({
      messages: history,
      model: MODEL,
      budgetTokens,
    });

    expect(context[0]).toEqual(history[0]);
    expect(context.slice(-5)).toEqual(history.slice(-5));
    expect(outputOf(context[2])).toBe(PRUNED_TOOL_OUTPUT);
    expect(estimateTokens(context)).toBeLessThanOrEqual(budgetTokens);
    // Pruning outputs was enough: no message was dropped.
    expect(context).toHaveLength(41);
    expectPairedToolCalls(context);
  });

  test("prunes the current turn's oldest outputs but keeps the newest 40k tokens", () => {
    // One turn, five outputs of about 20k tokens each.
    const history = turn("only", 5, 80_000, false);

    const context = buildModelContext({
      messages: history,
      model: MODEL,
      budgetTokens: 60_000,
    });

    expect(context[0]).toEqual(history[0]);
    expect(outputOf(context[2])).toBe(PRUNED_TOOL_OUTPUT);
    expect(outputOf(context[4])).toBe(PRUNED_TOOL_OUTPUT);
    expect(outputOf(context[6])).toBe(PRUNED_TOOL_OUTPUT);
    expect(context.slice(-4)).toEqual(history.slice(-4));
    expect(estimateTokens(context)).toBeLessThanOrEqual(60_000);
  });

  test("drops whole earlier turns last, keeping the original request", () => {
    const longReply = "x".repeat(4_000);
    const history = [
      user("original request"),
      reply(longReply),
      ...turn("second", 1, 80),
      user("third"),
      reply(longReply),
      user("current request"),
    ];

    const context = buildModelContext({
      messages: history,
      model: MODEL,
      budgetTokens: 1_200,
    });

    expect(context[0]).toEqual(user("original request"));
    expect(context.at(-1)).toEqual(user("current request"));
    expect(context).not.toContainEqual(reply(longReply));
    expect(estimateTokens(context)).toBeLessThanOrEqual(1_200);
    expectPairedToolCalls(context);
  });

  test("keeps system messages", () => {
    const system: ModelMessage = { role: "system", content: "Be careful." };
    const history = [system, ...turn("first", 6, 400), user("now")];

    const context = buildModelContext({
      messages: history,
      model: MODEL,
      budgetTokens: 300,
    });

    expect(context[0]).toEqual(system);
    expect(context[1]).toEqual(history[1]);
  });

  test("a slightly longer history prunes the same prefix, so the cache holds", () => {
    const before = [
      ...turn("first", 8, 400),
      ...turn("second", 8, 400),
      ...turn("current", 1, 400, false),
    ];
    const after = [...before, call("current-2"), result("current-2", "short")];
    const budgetTokens = 2_000;

    const first = buildModelContext({
      messages: before,
      model: MODEL,
      budgetTokens,
    });
    const second = buildModelContext({
      messages: after,
      model: MODEL,
      budgetTokens,
    });

    expect(second.slice(0, first.length)).toEqual(first);
  });
});

describe("buildModelContext after a compaction", () => {
  const history = [...turn("first", 2, 80), ...turn("second", 3, 80, false)];

  test("starts from the summary when the cut is at a user message", () => {
    const context = buildModelContext({
      messages: history,
      model: MODEL,
      compaction: { summary: "First turn finished.", keepFrom: 6 },
    });

    expect(context[0]).toEqual(
      user(
        "<conversation_summary>\nEarlier messages in this conversation were replaced by this summary. Where it differs from the user's own messages or from the files, trust those.\n\nFirst turn finished.\n</conversation_summary>",
      ),
    );
    expect(context.slice(1)).toEqual(history.slice(6));
  });

  test("keeps the current request word for word when the cut is inside its turn", () => {
    // Message 9 is the second turn's second tool call.
    const context = buildModelContext({
      messages: history,
      model: MODEL,
      compaction: { summary: "Halfway.", keepFrom: 9 },
    });

    expect(context[1]).toEqual(user("second: do the thing"));
    expect(context.slice(2)).toEqual(history.slice(9));
    expectPairedToolCalls(context);
  });

  test("still prunes when the kept messages alone are over budget", () => {
    const long = [...turn("old", 1, 80), ...turn("now", 6, 2_000, false)];

    const context = buildModelContext({
      messages: long,
      model: MODEL,
      compaction: { summary: "Old turn.", keepFrom: 4 },
      budgetTokens: 2_000,
    });

    expect(JSON.stringify(context[0])).toContain("Old turn.");
    expect(context[1]).toEqual(user("now: do the thing"));
    expectPairedToolCalls(context);
  });
});

describe("a long task through the real SDK loop", () => {
  test("the 21st model call still carries the original request (acceptance)", async () => {
    const original = "Add a perimeter function to all six shape modules";
    let callNumber = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        callNumber += 1;
        return {
          content: [
            {
              type: "tool-call",
              toolCallId: `call-${callNumber}`,
              toolName: "read_file",
              input: JSON.stringify({ path: `src/file-${callNumber}.ts` }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: "tool_use" },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        };
      },
    });

    const history: ModelMessage[] = [user(original)];
    for (let request = 1; request <= 20; request += 1) {
      const step = await generateText({
        model,
        messages: buildModelContext({ messages: history, model: MODEL }),
        tools: getCodingToolsForMode("build"),
      });
      history.push(
        ...step.response.messages,
        result(`call-${request}`, `contents of file ${request}`),
      );
    }
    await generateText({
      model,
      messages: buildModelContext({ messages: history, model: MODEL }),
      tools: getCodingToolsForMode("build"),
    });

    const lastPrompt = JSON.stringify(model.doGenerateCalls.at(-1)?.prompt);
    expect(model.doGenerateCalls).toHaveLength(21);
    expect(lastPrompt).toContain(original);
    expect(lastPrompt).toContain("contents of file 1");
  });
});

describe("a check's result", () => {
  function checkResult(): ModelMessage {
    const message = checksMessage({
      runs: [
        {
          kind: "test",
          command: "bun run test",
          folder: "",
          outcome: "failed",
          tests: null,
          problems: null,
          before: null,
          output: "FAILED",
          changed: { paths: [], total: 0 },
          changesKnown: true,
        },
      ],
      missing: [],
      notRun: null,
      mayHaveMissed: false,
      sentBack: true,
      sessionCredits: null,
    });
    if (message === null) {
      throw new Error("a check that ran has a message");
    }
    return message;
  }

  test("isn't taken for the user's request when history is dropped", () => {
    const messages = [
      ...turn("first", 2, 2_000),
      ...turn("second", 2, 2_000),
      ...turn("current", 1, 2_000),
      checkResult(),
      reply("fixed"),
    ];

    const context = buildModelContext({
      messages,
      model: MODEL,
      budgetTokens: 300,
    });

    expect(context).toContainEqual(user("current: do the thing"));
    expect(context).not.toContainEqual(user("second: do the thing"));
  });

  test("brings the request along when a compaction cuts right before it", () => {
    const messages = [
      ...turn("current", 1, 2_000),
      checkResult(),
      reply("fixed"),
    ];

    const context = buildModelContext({
      messages,
      model: MODEL,
      compaction: { summary: "S", keepFrom: messages.length - 2 },
    });

    expect(context.slice(1)).toEqual([
      user("current: do the thing"),
      checkResult(),
      reply("fixed"),
    ]);
  });
});
