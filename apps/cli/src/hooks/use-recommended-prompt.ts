import type { CodingModelId, Mode } from "newcode-ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { useEffect, useRef, useState } from "react";
import { client } from "../lib/client";

/**
 * The next prompt the composer suggests, once a turn sent from here is over
 * (C6: the server meters it). A suggestion never replaces what the user has
 * started typing, and one that comes after the next message is dropped.
 */
export function useRecommendedPrompt({
  sessionId,
  messages,
  ready,
  mode,
  modelId,
}: {
  sessionId: string;
  messages: CodingAgentUIMessage[];
  /** The session is loaded and idle, with no turn to go on. */
  ready: boolean;
  mode: Mode;
  modelId: CodingModelId;
}) {
  const [suggestion, setSuggestion] = useState("");
  const latestRef = useRef({ mode, modelId });
  latestRef.current = { mode, modelId };
  /** Counts requests, so only the latest one's answer is shown. */
  const requestRef = useRef(0);
  /** The reply before the user's message: a suggestion follows a new one. */
  const awaitingAfterRef = useRef<string | null | undefined>(undefined);
  const typedRef = useRef("");

  useEffect(() => {
    const reply = messages.at(-1);
    const after = awaitingAfterRef.current;
    if (
      !ready ||
      after === undefined ||
      reply?.role !== "assistant" ||
      reply.id === after
    ) {
      return;
    }
    awaitingAfterRef.current = undefined;
    if (typedRef.current.trim() !== "") {
      // Typed during the reply, so a suggestion would be paid for in vain.
      return;
    }
    requestRef.current += 1;
    const request = requestRef.current;

    async function loadSuggestion() {
      try {
        const res = await client.chat[":sessionId"].placeholder.$post({
          param: { sessionId },
          json: { messages, ...latestRef.current },
        });
        if (!res.ok || requestRef.current !== request) {
          return;
        }
        const placeholder = (await res.json()).placeholder.trim();
        if (placeholder !== "" && typedRef.current.trim() === "") {
          setSuggestion(placeholder);
        }
      } catch {
        // Suggestions are optional UX; chat completion should remain quiet.
      }
    }

    void loadSuggestion();
  }, [ready, messages, sessionId]);

  /** Wipes the suggestion, and drops one on its way. */
  function clear() {
    requestRef.current += 1;
    setSuggestion("");
  }

  return {
    suggestion,
    /** The user sent a message: suggest after the reply to it. */
    expect() {
      clear();
      typedRef.current = "";
      awaitingAfterRef.current = messages.at(-1)?.id ?? null;
    },
    /** The user stopped the turn: suggest nothing for it. */
    cancel() {
      clear();
      awaitingAfterRef.current = undefined;
    },
    onPromptChange(prompt: string) {
      typedRef.current = prompt;
    },
    /** The user took the suggestion into the composer. */
    accept(prompt: string) {
      typedRef.current = prompt;
      setSuggestion("");
    },
  };
}
