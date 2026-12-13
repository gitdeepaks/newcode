import type { ModelMessage, ToolResultPart } from "ai";
import { isChecksMessage } from "../checks/note";

/** The most of one tool call's input the summarizer sees. */
const TOOL_INPUT_CHARS = 1_000;
/** The most of one tool result the summarizer sees. */
const TOOL_OUTPUT_CHARS = 2_000;
/** The most transcript one summary reads: about 100k tokens. */
export const TRANSCRIPT_MAX_CHARS = 400_000;

/**
 * Writes messages as plain text for the summarizer. Sent as text rather
 * than as a conversation so the summarizer describes the work instead of
 * carrying on with it. Long tool inputs and outputs keep their start and
 * end; reasoning is left out.
 */
export function compactionTranscript(
  messages: readonly ModelMessage[],
  maxChars = TRANSCRIPT_MAX_CHARS,
): string {
  const entries = messages.map(transcriptEntry).filter((text) => text !== "");
  let length = entries.reduce((total, entry) => total + entry.length, 0);
  let omitted = 0;
  // The first entry is the original request; drop what follows it first.
  while (length > maxChars && entries.length > 2) {
    const [dropped] = entries.splice(1, 1);
    if (dropped !== undefined) {
      length -= dropped.length;
      omitted += 1;
    }
  }
  if (omitted > 0) {
    entries.splice(1, 0, `[${omitted} older entries left out]`);
  }
  return entries.join("\n\n");
}

function transcriptEntry(message: ModelMessage): string {
  switch (message.role) {
    case "system":
      return "";
    case "user": {
      const text =
        typeof message.content === "string"
          ? message.content
          : message.content
              .map((part) =>
                part.type === "text" ? part.text : `[${part.type}]`,
              )
              .join("\n");
      return isChecksMessage(message)
        ? `CHECK RESULT:\n${shorten(text, TOOL_OUTPUT_CHARS)}`
        : `USER:\n${text}`;
    }
    case "assistant": {
      if (typeof message.content === "string") {
        return `ASSISTANT:\n${message.content}`;
      }
      const lines = message.content.flatMap((part) => {
        switch (part.type) {
          case "text":
            return part.text.trim() === "" ? [] : [part.text];
          case "tool-call":
            return [
              `[calls ${part.toolName} ${shorten(JSON.stringify(part.input), TOOL_INPUT_CHARS)}]`,
            ];
          default:
            return [];
        }
      });
      return lines.length === 0 ? "" : `ASSISTANT:\n${lines.join("\n")}`;
    }
    case "tool":
      return message.content
        .flatMap((part) =>
          part.type === "tool-result"
            ? [
                `TOOL RESULT (${part.toolName}):\n${shorten(outputText(part.output), TOOL_OUTPUT_CHARS)}`,
              ]
            : [],
        )
        .join("\n\n");
  }
}

function outputText(output: ToolResultPart["output"]): string {
  return output.type === "text" || output.type === "error-text"
    ? output.value
    : JSON.stringify(output);
}

/** Keeps the start and end of long text, where the useful parts usually are. */
function shorten(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  const half = Math.floor(maxChars / 2);
  return `${text.slice(0, half)}\n… ${text.length - 2 * half} characters left out …\n${text.slice(-half)}`;
}
