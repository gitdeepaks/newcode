import {
  chmodSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const authSessionSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string().optional(),
  idToken: z.string().optional(),
  expiresAt: z.string().optional(),
  tokenType: z.string().optional(),
  scope: z.string().optional(),
  user: z
    .object({
      sub: z.string(),
      email: z.string().optional(),
      name: z.string().optional(),
      imageUrl: z.string().optional(),
    })
    .optional(),
});

export type AuthSession = z.infer<typeof authSessionSchema>;

export type AuthResult =
  | { status: "authenticated"; session: AuthSession }
  | { status: "signed-out" }
  /** There is a login, but it ran out and nobody answers to renew it. */
  | { status: "unreachable" };

/** The sign-in server takes this login no longer. */
export class LoginEndedError extends Error {
  override name = "LoginEndedError";
}

/** It is renewed so long before it runs out. */
const RENEW_BEFORE_MS = 60_000;
/** Longer than a renewal takes: a window that holds the lock has crashed. */
const LOCK_LASTS_MS = 40_000;
const LOCK_POLL_MS = 50;

/**
 * The user's login: the only one who reads, renews and writes it. Other
 * windows of newcode use the same file.
 */
export function createAuth({
  file,
  renew,
  onUnsaved,
}: {
  file: string;
  /** Throws `LoginEndedError`, or anything else if it couldn't ask. */
  renew: (session: AuthSession) => Promise<AuthSession>;
  /** The login works, but only until newcode is closed. Called once. */
  onUnsaved: () => void;
}) {
  const listeners = new Set<() => void>();
  let renewing: Promise<AuthResult> | null = null;
  /** The refresh token of a login that has ended. */
  let ended: string | null = null;
  /** A newer login than the one in the file, which can't be written. */
  let unsaved: { session: AuthSession; insteadOf: string | null } | null = null;
  let hasToldUnsaved = false;
  /** What the file has although the user signed out: it can't be deleted. */
  let left: string | null = null;

  function read(): AuthSession | null {
    const text = readOrNull(file);
    if (unsaved !== null && unsaved.insteadOf === text) {
      return unsaved.session;
    }
    if (text === left) {
      return null;
    }
    try {
      return text === null ? null : authSessionSchema.parse(JSON.parse(text));
    } catch {
      return null;
    }
  }

  function write(session: AuthSession) {
    unsaved = null;
    try {
      writePrivately(file, `${JSON.stringify(session, null, 2)}\n`);
    } catch {
      unsaved = { session, insteadOf: readOrNull(file) };
      if (!hasToldUnsaved) {
        hasToldUnsaved = true;
        onUnsaved();
      }
    }
  }

  async function renewOnce(): Promise<AuthResult> {
    const unlock = await lock(`${file}.lock`);
    try {
      // Another window may have renewed it meanwhile.
      const session = read();
      if (session === null || !runsOut(session, RENEW_BEFORE_MS)) {
        return session === null
          ? { status: "signed-out" }
          : { status: "authenticated", session };
      }
      const { refreshToken } = session;
      if (refreshToken === undefined || refreshToken === ended) {
        return { status: "signed-out" };
      }
      try {
        const renewed = await renew(session);
        // Not after a sign-out or a new sign-in in the meantime.
        if (read()?.refreshToken === refreshToken) {
          write(renewed);
          return { status: "authenticated", session: renewed };
        }
      } catch (error) {
        if (error instanceof LoginEndedError) {
          ended = refreshToken;
          return { status: "signed-out" };
        }
        return runsOut(session, 0)
          ? { status: "unreachable" }
          : { status: "authenticated", session };
      }
    } finally {
      unlock();
    }
    return now();
  }

  /** Without waiting for anyone. */
  function now(): AuthResult {
    const session = read();
    return session === null || runsOut(session, 0)
      ? { status: "signed-out" }
      : { status: "authenticated", session };
  }

  function tell() {
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    /** Who is signed in, with a login that can be used now. */
    async current(): Promise<AuthResult> {
      const session = read();
      if (session === null) {
        return { status: "signed-out" };
      }
      if (!runsOut(session, RENEW_BEFORE_MS)) {
        return { status: "authenticated", session };
      }
      if (session.refreshToken === ended) {
        return { status: "signed-out" };
      }
      renewing ??= renewOnce().finally(() => {
        renewing = null;
      });
      return renewing;
    },
    /** The login as it is kept, also one that has run out. */
    stored: read,
    set(session: AuthSession) {
      write(authSessionSchema.parse(session));
      tell();
    },
    clear() {
      unsaved = null;
      try {
        rmSync(file, { force: true });
      } catch {
        left = readOrNull(file);
      }
      tell();
    },
    /** For a sign-in or sign-out in this window. Returns what ends it. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function runsOut({ expiresAt }: AuthSession, withinMs: number): boolean {
  if (expiresAt === undefined) {
    return false;
  }
  const at = Date.parse(expiresAt);
  return Number.isNaN(at) || at - Date.now() <= withinMs;
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function writePrivately(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 0o600 });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  chmodSync(file, 0o600);
}

/** One window at a time. Returns what lets the next one in. */
async function lock(file: string): Promise<() => void> {
  for (;;) {
    try {
      closeSync(openSync(file, "wx", 0o600));
      return () => rmSync(file, { force: true });
    } catch (error) {
      const isHeld =
        error instanceof Error && "code" in error && error.code === "EEXIST";
      if (!isHeld) {
        // No lock can be made here. Better to renew twice than never.
        return () => {};
      }
    }
    const since = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    if (since !== undefined && Date.now() - since > LOCK_LASTS_MS) {
      rmSync(file, { force: true });
    } else {
      await Bun.sleep(LOCK_POLL_MS);
    }
  }
}
