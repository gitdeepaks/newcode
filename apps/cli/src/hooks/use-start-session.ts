import { useNavigate } from "react-router";
import { toast } from "../components/toast";
import { client } from "../lib/client";
import { asSentence } from "../lib/failure";
import { load } from "../lib/load";
import type { ChatLocationState } from "../routes/state";

/**
 * Creates a chat session and opens it; the chat screen then sends
 * `state.prompt` in `state.mode`. Failures become toasts. Returns whether it
 * opened one.
 */
export function useStartSession() {
  const navigate = useNavigate();

  return async function startSession(
    state: ChatLocationState,
  ): Promise<boolean> {
    const loaded = await load(
      (options) => client.sessions.$post(undefined, options),
      async (res) => (res.ok ? (await res.json()).id : null),
    );
    if (!loaded.ok) {
      toast.error("Could not start a chat session", {
        description: asSentence(loaded.reason),
        duration: 9000,
      });
      return false;
    }
    navigate(`/sessions/${loaded.value}`, { state });
    return true;
  };
}
