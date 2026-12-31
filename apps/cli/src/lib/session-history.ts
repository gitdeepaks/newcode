import { validateCodingAgentMessages } from "newcode-ai/client";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { client } from "./client";
import { type Loaded, load } from "./load";

/** Set if the session is a subagent's, which is only to read. */
export type SubagentOf = { agent: string; parentId: string };

export type SessionHistory = {
  messages: CodingAgentUIMessage[];
  subagent: SubagentOf | null;
};

/** A session's messages, whole or not at all; "gone" if there is no such one. */
export function loadHistory(
  sessionId: string,
): Promise<Loaded<SessionHistory | "gone">> {
  return load(
    (options) =>
      client.sessions[":id"].messages.$get(
        { param: { id: sessionId } },
        options,
      ),
    async (res) => {
      if (res.status === 404) {
        return "gone";
      }
      if (!res.ok) {
        return null;
      }
      const data = await res.json();
      return {
        // Hono RPC widens the message union over JSON, so we narrow back to
        // `CodingAgentUIMessage[]` through the AI package's client helper.
        messages: await validateCodingAgentMessages(
          data.messages.map((message) => message.payload),
        ),
        // Servers from before subagents don't say.
        subagent: data.subagent ?? null,
      };
    },
  );
}
