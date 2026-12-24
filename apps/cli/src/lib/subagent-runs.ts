import type { TaskOutput } from "newcode-ai";
import type { SubagentProgress } from "newcode-ai/client";
import type { CodingAgentUIMessage } from "newcode-ai/server";

/** A reply streams in faster than a card has to be drawn again. */
const REDRAW_MS = 100;

/** The subagents of this run of the CLI, by the `task` call each is for. */
export const subagentRuns = createSubagentRuns();

export function createSubagentRuns() {
  const latest = new Map<string, SubagentProgress>();
  const results = new Map<string, TaskOutput>();
  /** What the screen shows, a moment behind. */
  let shown: ReadonlyMap<string, SubagentProgress> = new Map();
  const listeners = new Set<() => void>();
  let redraw: ReturnType<typeof setTimeout> | null = null;

  function tell() {
    redraw = null;
    shown = new Map(latest);
    for (const listener of listeners) {
      listener();
    }
  }
  function tellSoon() {
    if (redraw === null) {
      redraw = setTimeout(tell, REDRAW_MS);
    }
  }

  return {
    update(toolCallId: string, progress: SubagentProgress): void {
      latest.set(toolCallId, progress);
      tellSoon();
    },
    /** With its result; null if it couldn't start. */
    end(toolCallId: string, output: TaskOutput | null): void {
      latest.delete(toolCallId);
      if (output !== null) {
        results.set(toolCallId, output);
      }
      tellSoon();
    },
    /** Whether it has a result, which can reach the conversation later. */
    hasResult: (toolCallId: string): boolean => results.has(toolCallId),
    /**
     * A conversation from the server, with the results it doesn't have yet:
     * after a turn was stopped, they are only sent with the next message.
     */
    withResults(
      messages: readonly CodingAgentUIMessage[],
    ): CodingAgentUIMessage[] {
      return messages.map((message) => ({
        ...message,
        parts: message.parts.map((part) => {
          if (part.type !== "tool-task" || part.state !== "output-error") {
            return part;
          }
          const { toolCallId, input } = part;
          const output = results.get(toolCallId);
          return output === undefined || input === undefined
            ? part
            : {
                type: part.type,
                toolCallId,
                state: "output-available",
                input,
                output,
              };
        }),
      }));
    },
    /** Undefined before it started, and after it ended. */
    of: (toolCallId: string): SubagentProgress | undefined =>
      shown.get(toolCallId),
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
