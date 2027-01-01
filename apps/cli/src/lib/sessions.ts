import {
  type CodingModelId,
  MAX_TITLE_CHARS,
  type Mode,
  type Subagent,
} from "newcode-ai";
import { toast } from "../components/toast";
import { client } from "./client";
import { asSentence } from "./failure";
import { type Loaded, load } from "./load";
import { sessionFolders } from "./session-folders";

/** An export without the title is better than one that waits for it. */
const TITLE_TIMEOUT_MS = 3_000;

const NO_SESSION = { 404: "the server has no such session for you." };

/** Gives a session a name of the user's own. Says how it went. */
export async function renameSession(
  id: string,
  title: string,
): Promise<boolean> {
  const renamed = await load(
    (options) =>
      client.sessions[":id"].$patch(
        { param: { id }, json: { title } },
        options,
      ),
    async (res) => (res.ok ? true : null),
    {
      ...NO_SESSION,
      400: `a name can have ${MAX_TITLE_CHARS} characters at most.`,
    },
  );
  if (renamed.ok) {
    toast.success("Session renamed", { description: title });
  }
  return isDone("Could not rename the session", renamed);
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
  const deleted = await load(
    (options) => client.sessions[":id"].$delete({ param: { id } }, options),
    async (res) => (res.ok ? true : null),
    NO_SESSION,
  );
  if (deleted.ok) {
    toast.success("Session deleted");
    void sessionFolders.forget(id);
  }
  return isDone("Could not delete the session", deleted);
}

/**
 * A new session with this one's history, up to the reply to one of the
 * user's messages. Null if it failed, which the user has been told.
 */
export async function forkSession(
  id: string,
  upToMessageId: string,
): Promise<string | null> {
  const forked = await load(
    (options) =>
      client.sessions[":id"].fork.$post(
        { param: { id }, json: { upToMessageId } },
        options,
      ),
    async (res) => (res.status === 201 ? (await res.json()).id : null),
    NO_SESSION,
  );
  isDone("Could not fork the session", forked);
  return forked.ok ? forked.value : null;
}

/**
 * The session a subagent works in. Throws with the reason if there can't be
 * one, for the model to read.
 */
export async function startSubagent(
  parentId: string,
  child: {
    agent: Subagent;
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

/** Tells the user if it isn't. */
function isDone(failure: string, loaded: Loaded<unknown>): boolean {
  if (!loaded.ok) {
    toast.error(failure, { description: asSentence(loaded.reason) });
  }
  return loaded.ok;
}
