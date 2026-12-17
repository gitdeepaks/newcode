import { describe, expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { NO_USAGE } from "newcode-ai";
import { describeCutOff, shouldContinueTurn } from "./reply-cut-off";

type Part = UIMessage["parts"][number];

function reply(parts: Part[], cutOffBy?: "balance" | "model_limit"): UIMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: [{ type: "step-start" }, ...parts],
    metadata: {
      usage: NO_USAGE,
      contextTokens: 0,
      compactionId: null,
      ...(cutOffBy === undefined ? {} : { cutOffBy }),
    },
  };
}

/** Anthropic: the input stops arriving. */
const unfinishedEdit: Part = {
  type: "tool-edit_file",
  toolCallId: "c1",
  state: "input-streaming",
  input: { path: "src/a.ts", oldString: "x" },
};
/** OpenAI: the raw text of the input, reported as invalid. */
const invalidWrite: Part = {
  type: "tool-write_file",
  toolCallId: "c2",
  state: "output-error",
  input: '{"path":"src/\\"b\\".ts","content":"const',
  errorText: "Invalid input",
};
const finishedRead: Part = {
  type: "tool-read_file",
  toolCallId: "c3",
  state: "output-available",
  input: { path: "c.ts" },
  output: { content: "", totalLines: 0, truncated: false },
};

describe("describeCutOff", () => {
  test("names the file an unfinished edit would have changed", () => {
    expect(describeCutOff(reply([unfinishedEdit], "balance"))).toBe(
      "Reply cut off: your credits ran low. src/a.ts was not changed. Top up with /upgrade, then ask it to continue.",
    );
    expect(describeCutOff(reply([invalidWrite], "balance"))).toContain(
      'src/"b".ts was not changed.',
    );
  });

  test("covers multi_edit and apply_patch", () => {
    const multiEdit: Part = {
      ...unfinishedEdit,
      type: "tool-multi_edit",
      input: { path: "src/m.ts", edits: [] },
    };
    const patch: Part = {
      ...unfinishedEdit,
      type: "tool-apply_patch",
      input: { patch: "*** Begin Patch\n*** Update File: a.py" },
    };

    expect(describeCutOff(reply([multiEdit], "balance"))).toContain(
      "src/m.ts was not changed.",
    );
    expect(describeCutOff(reply([patch], "balance"))).toContain(
      "The patch was not applied: no file was changed.",
    );
  });

  test("says so when the input broke off before the path", () => {
    expect(
      describeCutOff(reply([{ ...invalidWrite, input: '{"pa' }], "balance")),
    ).toContain("The file was not changed.");
  });

  test("doesn't claim a tool that ran didn't", () => {
    expect(
      describeCutOff(
        reply([finishedRead, { type: "text", text: "So" }], "model_limit"),
      ),
    ).toBe(
      "Reply cut off: it reached the model's longest reply. Ask it to continue in smaller steps.",
    );
  });

  test("is null for a reply the model finished", () => {
    expect(describeCutOff(reply([finishedRead]))).toBeNull();
  });
});

describe("shouldContinueTurn", () => {
  test("goes on with tool results, but not from a cut-off", () => {
    expect(shouldContinueTurn({ messages: [reply([finishedRead])] })).toBe(
      true,
    );
    expect(
      shouldContinueTurn({ messages: [reply([invalidWrite], "balance")] }),
    ).toBe(false);
  });

  test("waits for the user after a plain reply", () => {
    expect(
      shouldContinueTurn({ messages: [reply([{ type: "text", text: "Hi" }])] }),
    ).toBe(false);
  });
});
