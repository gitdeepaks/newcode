import { expect, test } from "bun:test";
import { type MessageMetadata, NO_USAGE } from "newcode-ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { messageLabels } from "./message-labels";

const CURRENT = {
  mode: "build",
  agent: null,
  modelId: "claude-haiku-5-5",
  turnOpen: false,
} as const;

function user(id: string): CodingAgentUIMessage {
  return { id, role: "user", parts: [{ type: "text", text: "Go" }] };
}

function reply(
  id: string,
  labels: Partial<MessageMetadata> | null,
): CodingAgentUIMessage {
  return {
    id,
    role: "assistant",
    parts: [{ type: "text", text: "Done" }],
    ...(labels === null
      ? {}
      : {
          metadata: {
            usage: NO_USAGE,
            contextTokens: 10,
            compactionId: null,
            ...labels,
          },
        }),
  };
}

test("a reply is labelled as the server stamped it, and its prompt takes its mode", () => {
  const messages = [
    user("u1"),
    reply("r1", {
      mode: "plan",
      modelId: "claude-sonnet-5-5",
      durationMs: 2500,
    }),
  ];

  expect(messageLabels(messages, 1, CURRENT)).toEqual({
    mode: "plan",
    agent: null,
    modelId: "claude-sonnet-5-5",
    durationMs: 2500,
  });
  expect(messageLabels(messages, 0, CURRENT).mode).toBe("plan");
});

test("a model that left the registry has no label", () => {
  const messages = [user("u1"), reply("r1", { modelId: "gpt-retired" })];

  expect(messageLabels(messages, 1, CURRENT).modelId).toBeUndefined();
});

test("the reply being written has the current model, and no duration until the turn is over", () => {
  const messages = [user("u1"), reply("r1", null)];
  const open = { ...CURRENT, mode: "plan", turnOpen: true } as const;

  expect(messageLabels(messages, 1, open)).toEqual({
    mode: "plan",
    agent: null,
    modelId: "claude-haiku-5-5",
    durationMs: undefined,
  });
  expect(messageLabels(messages, 0, open).mode).toBe("plan");

  const stamped = [user("u1"), reply("r1", { durationMs: 900 })];
  expect(messageLabels(stamped, 1, open).durationMs).toBeUndefined();
  expect(messageLabels(stamped, 1, CURRENT).durationMs).toBe(900);
});

test("an earlier reply keeps its labels while the next turn runs", () => {
  const messages = [
    user("u1"),
    reply("r1", { modelId: "claude-sonnet-5-5", durationMs: 1200 }),
    user("u2"),
  ];

  expect(messageLabels(messages, 1, { ...CURRENT, turnOpen: true })).toEqual({
    mode: "build",
    agent: null,
    modelId: "claude-sonnet-5-5",
    durationMs: 1200,
  });
});

test("an old reply without labels isn't given the current model", () => {
  const messages = [user("u1"), reply("r1", null), user("u2")];

  expect(messageLabels(messages, 1, CURRENT).modelId).toBeUndefined();
});

test("a reply by an agent from a file has its name, also while it is written", () => {
  const messages = [
    user("u1"),
    reply("r1", { mode: "plan", agent: "reviewer" }),
    user("u2"),
    reply("r2", { mode: "build" }),
    user("u3"),
    reply("r3", null),
  ];
  const current = { ...CURRENT, agent: "writer", turnOpen: true };
  const names = messages.map(
    (_, index) => messageLabels(messages, index, current).agent,
  );
  expect(names).toEqual([
    "reviewer",
    "reviewer",
    null,
    null,
    "writer",
    "writer",
  ]);
});
