import type { ToolCallWatch } from "newcode-ai/client";

const SHOWN_LINES = 15;
/** Enough for the shown lines; a line longer than this is cut anyway. */
const KEPT_CHARS = 16 * 1024;
/** A command can print far faster than a screen can be read. */
const REDRAW_MS = 100;

type RunningTool = {
  abort: AbortController;
  /** The end of what it has printed, as it came. */
  raw: string;
  /** The last lines of it, for the screen. */
  tail: string;
};

/** The tool calls that run now: what they print, and the way to stop them. */
export const runningTools = createRunningTools();

export function createRunningTools() {
  const running = new Map<string, RunningTool>();
  const listeners = new Set<() => void>();
  let redraw: ReturnType<typeof setTimeout> | null = null;

  function tell() {
    redraw = null;
    for (const tool of running.values()) {
      tool.tail = lastLines(tool.raw);
    }
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    /** Follows a call from its start until `done`. */
    watch(
      toolCallId: string,
    ): ToolCallWatch & { signal: AbortSignal; done(): void } {
      const tool: RunningTool = {
        abort: new AbortController(),
        raw: "",
        tail: "",
      };
      running.set(toolCallId, tool);
      return {
        signal: tool.abort.signal,
        onOutput(text) {
          tool.raw = (tool.raw + text).slice(-KEPT_CHARS);
          if (redraw === null) {
            redraw = setTimeout(tell, REDRAW_MS);
          }
        },
        done() {
          running.delete(toolCallId);
        },
      };
    },

    /** Stops them all; each still gives what it has. */
    stop(): void {
      for (const { abort } of running.values()) {
        abort.abort();
      }
    },

    /** Empty when it hasn't printed anything, or doesn't run. */
    tailOf: (toolCallId: string): string => running.get(toolCallId)?.tail ?? "",

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it removes.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** The last lines as a terminal would show them. */
function lastLines(raw: string): string {
  const lines = Bun.stripANSI(raw).replaceAll("\r\n", "\n").split("\n");
  // The line that is being printed shows too, but not the end of the last.
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return (
    lines
      .slice(-SHOWN_LINES)
      // A progress display goes back to the start of its line and writes over it.
      .map((line) => line.slice(line.trimEnd().lastIndexOf("\r") + 1))
      .map((line) =>
        line.replaceAll("\t", "  ").replace(CONTROL_CHARACTERS, ""),
      )
      .join("\n")
  );
}
