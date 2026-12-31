import type { CodingModelId, Mode } from "newcode-ai";
import { validateCodingAgentMessages } from "newcode-ai/client";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { useCallback, useRef, useState } from "react";
import { toast } from "../components/toast";
import { client } from "../lib/client";
import { describeChatFailure, toChatFailure } from "../lib/failure";

/** `/compact`: asks the server to summarize the session's older history. */
export function useCompactSession({
  sessionId,
  onCompacted,
}: {
  sessionId: string;
  /** Gets the summary message to add to the conversation. */
  onCompacted: (message: CodingAgentUIMessage) => void;
}) {
  const [compacting, setCompacting] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  async function compact(input: {
    messages: CodingAgentUIMessage[];
    mode: Mode;
    modelId: CodingModelId;
  }) {
    if (input.messages.length === 0) {
      toastNothingToCompact();
      return;
    }
    const abort = new AbortController();
    abortRef.current = abort;
    setCompacting(true);
    try {
      const res = await client.chat[":sessionId"].compact.$post(
        { param: { sessionId }, json: input },
        { init: { signal: abort.signal } },
      );
      if (!res.ok) {
        toastFailure(new Error(await res.text()));
        return;
      }
      const body = await res.json();
      if (!("message" in body)) {
        toastNothingToCompact();
        return;
      }
      const [message] = await validateCodingAgentMessages([body.message]);
      if (message !== undefined && !abort.signal.aborted) {
        onCompacted(message);
        toast.success("Session compacted", {
          description:
            "Earlier messages were replaced by a summary for the model. Your history is unchanged.",
        });
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        toastFailure(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      setCompacting(false);
    }
  }

  const cancelCompact = useCallback(() => abortRef.current?.abort(), []);

  return { compacting, compact, cancelCompact };
}

function toastNothingToCompact() {
  toast.info("Nothing to compact yet", {
    description: "The whole conversation is recent enough to keep as it is.",
  });
}

function toastFailure(error: Error) {
  const failure = toChatFailure(error);
  const { title, description } = describeChatFailure(failure);
  toast.error(
    failure.kind === "unknown" || failure.kind === "unreachable"
      ? "Could not compact"
      : title,
    { description, duration: 9000 },
  );
}
