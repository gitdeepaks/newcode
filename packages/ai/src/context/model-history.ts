import { convertToModelMessages, isToolUIPart, type ModelMessage } from "ai";
import { formatUndoNote } from "../checkpoints/undo-note";
import { checksMessage } from "../checks/note";
import type { Checks } from "../checks/result";
import type { HistoryAnchor } from "../message-metadata";
import type { Mode } from "../modes";
import type { CodingAgentUIMessage } from "../server";
import { allCodingTools } from "../tools/registry";
import { modeChangeNote } from "./mode-change-note";
import { NO_RESULT_RECORDED } from "./unanswered-calls";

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
 * A `data-checks` part splits the reply it is in: what came of checking the
 * turn goes between what the model wrote before and after it.
 *
 * A tool call without a result gets one that says so: the turn was stopped
 * before it was sent, and providers refuse a call without a result.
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
    const converted: ModelMessage[] = [];
    for (const { parts, checks } of splitAtChecks(noted.parts)) {
      if (parts.length > 0) {
        converted.push(
          ...(await convertToModelMessages<CodingAgentUIMessage>(
            [{ ...noted, parts: parts.map(answered) }],
            {
              tools: allCodingTools,
              convertDataPart: (part) =>
                part.type === "data-undo"
                  ? { type: "text", text: formatUndoNote(part.data) }
                  : undefined,
            },
          )),
        );
      }
      const result = checks === null ? null : checksMessage(checks);
      if (result !== null) {
        converted.push(result);
      }
    }
    history.push(...converted);
    anchors.push(
      ...converted.map((_, offset) => ({ messageId: message.id, offset })),
    );
  }
  return { messages: history, anchors };
}

type Parts = CodingAgentUIMessage["parts"];

function answered(part: Parts[number]): Parts[number] {
  return isToolUIPart(part) && part.state === "input-available"
    ? { ...part, state: "output-error", errorText: NO_RESULT_RECORDED }
    : part;
}

/** The parts up to each check result, with that result, then the rest. */
function splitAtChecks(
  parts: Parts,
): { parts: Parts; checks: Checks | null }[] {
  const pieces: { parts: Parts; checks: Checks | null }[] = [];
  let current: Parts = [];
  for (const part of parts) {
    if (part.type === "data-checks") {
      pieces.push({ parts: current, checks: part.data });
      current = [];
    } else {
      current.push(part);
    }
  }
  return current.length === 0 && pieces.length > 0
    ? pieces
    : [...pieces, { parts: current, checks: null }];
}
