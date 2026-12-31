import { useNavigate } from "react-router";
import { toast } from "../components/toast";
import { client, SignInUnreachableError } from "../lib/client";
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
    try {
      const res = await client.sessions.$post();
      if (!res.ok) {
        toast.error("Could not start a chat session", {
          description: getSessionCreateFailureDescription(res.status),
          duration: 8000,
        });
        return false;
      }
      const { id } = await res.json();
      navigate(`/sessions/${id}`, { state });
      return true;
    } catch (err) {
      toast.error("Could not start a chat session", {
        description:
          err instanceof SignInUnreachableError
            ? `No session was started: ${err.message} Try again.`
            : `newcode can't reach the server: ${getErrorMessage(err)}`,
        duration: 9000,
      });
      return false;
    }
  };
}

function getSessionCreateFailureDescription(status: number) {
  if (status === 401) {
    return "The server rejected the request because you are not signed in. Run /login and try again.";
  }

  if (status === 403) {
    return "The server rejected the request because your account does not have access to create sessions.";
  }

  if (status >= 500) {
    return `The API returned ${status}, so the server failed while creating the session. Check the server logs and try again.`;
  }

  return `The API returned ${status}, so the session was not created. Check the request details and try again.`;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
