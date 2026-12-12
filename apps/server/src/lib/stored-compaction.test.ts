import { describe, expect, test } from "bun:test";
import { type MessageMetadata, NO_USAGE } from "newcode-ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { locateCompaction, reportedContextTokens } from "./stored-compaction";

const anchors = [
  { messageId: "u1", offset: 0 },
  { messageId: "a1", offset: 0 },
  { messageId: "a1", offset: 1 },
  { messageId: "a1", offset: 2 },
];

function metadata(
  contextTokens: number,
  compactionId: string | null,
): MessageMetadata {
  return { usage: NO_USAGE, contextTokens, sessionCostUsd: 0, compactionId };
}

function compactionPayload(messageId: string, offset: number) {
  return {
    id: "c1",
    role: "system",
    parts: [{ type: "text", text: "Summary." }],
    metadata: {
      ...metadata(900, "c1"),
      compaction: { keepFrom: { messageId, offset } },
    },
  };
}

describe("locateCompaction", () => {
  test("finds where the kept messages start, even inside a reply", () => {
    expect(locateCompaction(compactionPayload("a1", 2), anchors)).toEqual({
      id: "c1",
      summary: "Summary.",
      keepFrom: 3,
    });
  });

  test.each([
    { name: "no compaction", payload: undefined },
    { name: "a place not in the history", payload: compactionPayload("x", 0) },
    {
      name: "a system message that isn't a compaction",
      payload: {
        id: "s",
        role: "system",
        parts: [{ type: "text", text: "?" }],
      },
    },
  ])("is null for $name", ({ payload }) => {
    expect(locateCompaction(payload, anchors)).toBeNull();
  });
});

describe("reportedContextTokens", () => {
  const compaction = { id: "c1", summary: "Summary.", keepFrom: 3 };
  function conversation(reply: MessageMetadata | undefined) {
    const messages: CodingAgentUIMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Go" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "text", text: "Done" }],
        metadata: reply,
      },
      { id: "u2", role: "user", parts: [{ type: "text", text: "More" }] },
    ];
    return messages;
  }

  test("is the last reply's count", () => {
    expect(
      reportedContextTokens(conversation(metadata(50_000, null)), null),
    ).toBe(50_000);
    expect(
      reportedContextTokens(conversation(metadata(9_000, "c1")), compaction),
    ).toBe(9_000);
  });

  test("is null when the count predates the compaction", () => {
    expect(
      reportedContextTokens(conversation(metadata(110_000, null)), compaction),
    ).toBeNull();
  });

  test("is null when no reply has usage (sessions from before Day 4)", () => {
    expect(reportedContextTokens(conversation(undefined), null)).toBeNull();
  });
});
