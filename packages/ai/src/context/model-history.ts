import { convertToModelMessages, isToolUIPart, type ModelMessage } from "ai";
import { formatUndoNote } from "../checkpoints/undo-note";
import { checksMessage } from "../checks/note";
import type { Checks } from "../checks/result";
import type { HistoryAnchor } from "../message-metadata";
import type { Mode } from "../modes";
import type { CodingAgentUIMessage } from "../server";
import { storedCodingTools } from "../tools/registry";
import {
  type Addressee,
  agentChangeNote,
  modeChangeNote,
} from "./mode-change-note";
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
 * than added to the latest request, so the prompt cache holds. A switch to or
 * from an agent of a file is told too: which one a message was for is in the
 * reply to it, and `agent` says it for the newest, which has none yet.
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
  agent: string | null = null,
): Promise<{ messages: ModelMessage[]; anchors: HistoryAnchor[] }> {
  const history: ModelMessage[] = [];
  const anchors: HistoryAnchor[] = [];
  let previous: Addressee | null = null;
  const conversation = messages.filter(({ role }) => role !== "system");
  const hasAgents =
    agent !== null ||
    conversation.some(({ metadata }) => metadata?.agent !== undefined);
  for (const [index, message] of conversation.entries()) {
    const from: Addressee | null = previous;
    const messageAgent = agentOf(message, conversation[index + 1], agent);
    // A reply that was stopped doesn't say who wrote it. Where that can have
    // been an agent from a file, its mode alone would be told wrongly.
    if (messageAgent !== undefined || !hasAgents) {
      previous = addresseeOf(previous, modes.get(message.id), messageAgent);
    }
    const note =
      message.role === "user" && from !== null && previous !== null
        ? changeNote(from, previous)
        : null;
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
              tools: storedCodingTools,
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

/**
 * The agent from a file that a message was for, or null for a mode: as the
 * reply to it says. Undefined where a reply is missing or says nothing.
 */
function agentOf(
  message: CodingAgentUIMessage,
  next: CodingAgentUIMessage | undefined,
  newestAgent: string | null,
): string | null | undefined {
  if (message.role === "user" && next === undefined) {
    return newestAgent;
  }
  const reply = message.role === "user" ? next : message;
  return reply?.role === "assistant" && reply.metadata !== undefined
    ? (reply.metadata.agent ?? null)
    : undefined;
}

/** Unknown is the same as before. */
function addresseeOf(
  previous: Addressee | null,
  mode: Mode | undefined,
  agent: string | null | undefined,
): Addressee | null {
  if (mode === undefined) {
    return previous;
  }
  return {
    mode,
    agent: agent === undefined ? (previous?.agent ?? null) : agent,
  };
}

function changeNote(from: Addressee, to: Addressee): string | null {
  if (from.agent !== to.agent) {
    return agentChangeNote(from, to);
  }
  return to.agent === null && from.mode !== to.mode
    ? modeChangeNote(from.mode, to.mode)
    : null;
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
