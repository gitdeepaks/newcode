import type { CodingModelId, Mode, SubagentName } from "newcode-ai";
import { toast } from "../components/toast";
import { client } from "./client";

/** An export without the title is better than one that waits for it. */
const TITLE_TIMEOUT_MS = 3_000;

/** Gives a session a name of the user's own. Says how it went. */
export async function renameSession(
  id: string,
  title: string,
): Promise<boolean> {
  return request("Could not rename the session", async () => {
    const res = await client.sessions[":id"].$patch({
      param: { id },
      json: { title },
    });
    if (res.ok) {
      toast.success("Session renamed", { description: title });
    }
    return res;
  });
}

/**
 * What a session is called in /sessions. Null if the server can't say, or
 * has no title for it.
 */
export async function fetchSessionTitle(id: string): Promise<string | null> {
  try {
    const res = await client.sessions.$get(undefined, {
      init: { signal: AbortSignal.timeout(TITLE_TIMEOUT_MS) },
    });
    if (!res.ok) {
      return null;
    }
    const { sessions } = await res.json();
    return sessions.find((session) => session.id === id)?.title ?? null;
  } catch {
    return null;
  }
}

/** Deletes a session and its history. Says how it went. */
export async function deleteSession(id: string): Promise<boolean> {
  return request("Could not delete the session", async () => {
    const res = await client.sessions[":id"].$delete({ param: { id } });
    if (res.ok) {
      toast.success("Session deleted");
    }
    return res;
  });
}

/**
 * A new session with this one's history, up to the reply to one of the
 * user's messages. Null if it failed, which the user has been told.
 */
export async function forkSession(
  id: string,
  upToMessageId: string,
): Promise<string | null> {
  let forkId: string | null = null;
  await request("Could not fork the session", async () => {
    const res = await client.sessions[":id"].fork.$post({
      param: { id },
      json: { upToMessageId },
    });
    if (res.status === 201) {
      forkId = (await res.json()).id;
    }
    return res;
  });
  return forkId;
}

/**
 * The session a subagent works in. Throws with the reason if there can't be
 * one, for the model to read.
 */
export async function startSubagent(
  parentId: string,
  child: {
    agent: SubagentName;
    turnId: string;
    mode: Mode;
    modelId: CodingModelId;
  },
  signal: AbortSignal | undefined,
): Promise<string> {
  const res = await client.sessions[":id"].subagents.$post(
    { param: { id: parentId }, json: child },
    { init: signal === undefined ? {} : { signal } },
  );
  switch (res.status) {
    case 201:
      return (await res.json()).id;
    case 409:
      throw new Error((await res.json()).message);
    default:
      throw new Error(
        "The server couldn't start a subagent. Do the work yourself.",
      );
  }
}

/**
 * Asks the server to name a session after its first turn. Quiet: the name
 * shows in /sessions, and a failure only leaves the first prompt there.
 */
export async function nameSession(id: string): Promise<void> {
  try {
    await client.sessions[":id"].title.$post({ param: { id } });
  } catch {
    // The session list falls back to the first prompt.
  }
}

async function request(
  failure: string,
  send: () => Promise<{ ok: boolean; status: number }>,
): Promise<boolean> {
  try {
    const res = await send();
    if (!res.ok) {
      toast.error(failure, {
        description:
          res.status === 404
            ? "The server has no such session for you."
            : `The server answered ${res.status}.`,
      });
    }
    return res.ok;
  } catch (error) {
    toast.error(failure, {
      description: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
