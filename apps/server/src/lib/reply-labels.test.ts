import { expect, test } from "bun:test";
import { withReplyLabels } from "./reply-labels";

const ASKED = new Date("2026-12-20T10:00:00Z");
const ANSWERED = new Date("2026-12-20T10:00:04Z");
const METADATA = { usage: {}, contextTokens: 10, compactionId: null };

function stored(
  role: "user" | "assistant",
  createdAt: Date,
  payload: unknown,
  model: string | null = null,
) {
  return { role, mode: "plan", model, createdAt, payload } as const;
}

test("a reply from before the server stamped labels gets them from its row", () => {
  const prompt = { id: "u1", role: "user", parts: [] };
  const [user, reply] = withReplyLabels([
    stored("user", ASKED, prompt),
    stored(
      "assistant",
      ANSWERED,
      { id: "r1", metadata: METADATA },
      "claude-haiku-5-5",
    ),
  ]);

  expect(user).toBe(prompt);
  expect(reply).toEqual({
    id: "r1",
    metadata: {
      ...METADATA,
      mode: "plan",
      modelId: "claude-haiku-5-5",
      durationMs: 4000,
    },
  });
});

test("labels the server stamped are kept", () => {
  const labels = { mode: "build", modelId: "gpt-6-luna", durationMs: 12 };
  const [, reply] = withReplyLabels([
    stored("user", ASKED, { id: "u1" }),
    stored(
      "assistant",
      ANSWERED,
      { id: "r1", metadata: { ...METADATA, ...labels } },
      "claude-haiku-5-5",
    ),
  ]);

  expect(reply).toEqual({ id: "r1", metadata: { ...METADATA, ...labels } });
});

test("a reply without metadata is left as it is", () => {
  const payload = { id: "r1", parts: [] };

  expect(withReplyLabels([stored("assistant", ANSWERED, payload)])).toEqual([
    payload,
  ]);
});
