import { reasonOf, reasonOfStatus } from "./failure";

/** A server that takes this long has stopped answering. */
const TIMEOUT_MS = 60_000;

/** `reason` ends a sentence such as "Could not load your sessions: ". */
export type Loaded<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * Something that a screen can't go on without. It never throws, so that the
 * screen can say what is wrong and offer to try again. `read` gives null for
 * a response that isn't the one asked for, and `reasons` has better words for
 * the status of some.
 */
export async function load<R extends { status: number }, T>(
  request: (options: { init: RequestInit }) => Promise<R>,
  read: (response: R) => Promise<T | null>,
  reasons: Readonly<Record<number, string>> = {},
): Promise<Loaded<T>> {
  let response: R;
  try {
    response = await request({
      init: { signal: AbortSignal.timeout(TIMEOUT_MS) },
    });
  } catch (error) {
    return { ok: false, reason: reasonOf(error) };
  }
  try {
    const value = await read(response);
    return value === null
      ? {
          ok: false,
          reason: reasons[response.status] ?? reasonOfStatus(response.status),
        }
      : { ok: true, value };
  } catch {
    // Such as a session with parts that only a newer newcode knows.
    return {
      ok: false,
      reason:
        "newcode can't read what the server sent. The latest version of newcode may be able to.",
    };
  }
}
