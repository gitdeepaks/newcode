import { convertToModelMessages, type ModelMessage } from "ai";
import { formatUndoNote } from "../checkpoints/undo-note";
import type { HistoryAnchor } from "../message-metadata";
import type { Mode } from "../modes";
import type { CodingAgentUIMessage } from "../server";
import { allCodingTools } from "../tools/registry";
import { modeChangeNote } from "./mode-change-note";

/**
 * Converts stored messages to model messages, and says where each came
 * from, so a compaction can be stored as a place in the history and found
 * again. Anchors stay valid because a message only ever grows at its end.
 *
 * System messages are left out: the only ones stored are compactions, which
 * `buildModelContext` applies, and a client can't be trusted to send others.
 *
 * History can span modes, so it converts against every tool, not just the
 * active mode's. `modes` holds the mode each message was sent in, by message
 * id. The first user message after a switch says so: the system prompt only
 * describes the current mode, so the model would otherwise take its own
 * earlier edits for rule breaking. The note is part of the history rather
 * than added to the latest request, so the prompt cache holds.
 *
 * A `data-undo` part, from a message sent after `/undo`, becomes a note too.
 */
export async function toModelHistory(
  messages: readonly CodingAgentUIMessage[],
  modes: ReadonlyMap<string, Mode> = new Map(),
): Promise<{ messages: ModelMessage[]; anchors: HistoryAnchor[] }> {
  const history: ModelMessage[] = [];
  const anchors: HistoryAnchor[] = [];
  let previousMode: Mode | undefined;
  for (const message of messages) {
    if (message.role === "system") {
      continue;
    }
    const mode = modes.get(message.id);
    const note =
      message.role === "user" &&
      mode !== undefined &&
      previousMode !== undefined &&
      mode !== previousMode
        ? modeChangeNote(previousMode, mode)
        : null;
    previousMode = mode ?? previousMode;
    const noted: CodingAgentUIMessage =
      note === null
        ? message
        : {
            ...message,
            parts: [{ type: "text", text: note }, ...message.parts],
          };
    const converted = await convertToModelMessages<CodingAgentUIMessage>(
      [noted],
      {
        tools: allCodingTools,
        convertDataPart: ({ data }) => ({
          type: "text",
          text: formatUndoNote(data),
        }),
      },
    );
    history.push(...converted);
    anchors.push(
      ...converted.map((_, offset) => ({ messageId: message.id, offset })),
    );
  }
  return { messages: history, anchors };
}
