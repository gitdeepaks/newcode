import { convertToModelMessages, type ModelMessage } from "ai";
import type { HistoryAnchor } from "../message-metadata";
import type { CodingAgentUIMessage } from "../server";
import { allCodingTools } from "../tools/registry";

/**
 * Converts stored messages to model messages, and says where each came
 * from, so a compaction can be stored as a place in the history and found
 * again. Anchors stay valid because a message only ever grows at its end.
 *
 * System messages are left out: the only ones stored are compactions, which
 * `buildModelContext` applies, and a client can't be trusted to send others.
 *
 * History can span modes, so it converts against every tool, not just the
 * active mode's.
 */
export async function toModelHistory(
  messages: readonly CodingAgentUIMessage[],
): Promise<{ messages: ModelMessage[]; anchors: HistoryAnchor[] }> {
  const history: ModelMessage[] = [];
  const anchors: HistoryAnchor[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      continue;
    }
    const converted = await convertToModelMessages([message], {
      tools: allCodingTools,
    });
    history.push(...converted);
    anchors.push(
      ...converted.map((_, offset) => ({ messageId: message.id, offset })),
    );
  }
  return { messages: history, anchors };
}
