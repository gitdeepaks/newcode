import type { SubagentProgress } from "newcode-ai/client";

/** A reply streams in faster than a card has to be drawn again. */
const REDRAW_MS = 100;

/** The subagents that work now, by the `task` call each is for. */
export const subagentRuns = createSubagentRuns();

export function createSubagentRuns() {
  const latest = new Map<string, SubagentProgress>();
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
    /** Its result is in the conversation now. */
    end(toolCallId: string): void {
      latest.delete(toolCallId);
      tellSoon();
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
