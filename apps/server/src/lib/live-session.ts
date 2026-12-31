import { MessageRole, Prisma, prisma } from "@newcode/db";
import { z } from "zod";
import { chargeSessionTurns } from "./billing";

/**
 * Finds a session its user hasn't deleted, also a subagent's. Every query
 * that answers the user about a session goes through it or `ownSession`;
 * billing alone sees deleted ones.
 */
export function liveSession(id: string, userId: string) {
  return { id, userId, deletedAt: null } satisfies Prisma.SessionWhereInput;
}

/**
 * The same, for what a user does with a session: they can read a subagent's,
 * but not change, fork or continue it.
 */
export function ownSession(id: string, userId: string) {
  return {
    ...liveSession(id, userId),
    agent: null,
  } satisfies Prisma.SessionWhereInput;
}

/**
 * Locks the session's row until the transaction ends, so it can't be
 * deleted meanwhile. False if it is deleted already.
 */
export async function lockIfLive(
  db: Prisma.TransactionClient,
  sessionId: string,
): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Session"
    WHERE "id" = ${sessionId} AND "deletedAt" IS NULL
    FOR UPDATE`;
  return rows.length > 0;
}

/**
 * Writes to a session's history unless it is deleted, which can't happen
 * while the write runs. Null if it is deleted, and nothing was written.
 */
export function writeIfLive<T>(
  sessionId: string,
  write: (db: Prisma.TransactionClient) => Promise<T>,
): Promise<{ value: T } | null> {
  return prisma.$transaction(async (db) =>
    (await lockIfLive(db, sessionId)) ? { value: await write(db) } : null,
  );
}

const messageIdSchema = z.looseObject({ id: z.string() });

/**
 * Whether this session has a message of the user, or a reply, that isn't in
 * `messages`, which are as the window sent them. The start of a reply that the
 * user stopped may never have reached the window. It counts only once a model
 * call of it was finished.
 */
export async function hasOtherMessages(
  sessionId: string,
  messages: readonly unknown[],
): Promise<boolean> {
  const known = messages.flatMap((message) => {
    const parsed = messageIdSchema.safeParse(message);
    return parsed.success ? [parsed.data.id] : [];
  });
  const others = await prisma.message.count({
    where: {
      sessionId,
      id: { notIn: known },
      OR: [
        { role: MessageRole.user },
        {
          role: MessageRole.assistant,
          usage: { path: ["outputTokens"], gt: 0 },
        },
      ],
    },
  });
  return others > 0;
}

/**
 * Takes a user message out of the history that the model refused before any
 * reply. One whose turn has begun stays: it was answered, and is paid for.
 */
export async function forgetRefusedMessage(
  sessionId: string,
  messageId: string,
): Promise<void> {
  await writeIfLive(sessionId, async (db) => {
    if ((await db.turn.count({ where: { id: messageId } })) === 0) {
      await db.message.deleteMany({ where: { id: messageId, sessionId } });
    }
  });
}

/**
 * Deletes a session for its user: its messages and title go, and it is found
 * no more. Its turns and usage stay, as what they cost is the user's to pay:
 * its open turns are charged now, and any Polar misses, with the user's next
 * turn. The sessions of its subagents go with it; its forks stay. False if
 * the user has no such session.
 */
export async function deleteSession(
  id: string,
  userId: string,
): Promise<boolean> {
  const deleted = await prisma.$transaction(async (db) => {
    const owned = await db.session.count({ where: ownSession(id, userId) });
    if (owned === 0 || !(await lockIfLive(db, id))) {
      return false;
    }
    // The parent's lock holds off new children, and marking these locks them.
    const children = { parentId: id, agent: { not: null } };
    await db.session.updateMany({
      where: { OR: [{ id }, { ...children, deletedAt: null }] },
      // The title was written from the conversation, so it goes too.
      // So does the text of an agent's file.
      data: {
        deletedAt: new Date(),
        title: null,
        agentDefinition: Prisma.DbNull,
      },
    });
    await db.message.deleteMany({
      where: { OR: [{ sessionId: id }, { session: children }] },
    });
    return true;
  });
  if (deleted) {
    // It can't take another turn, so nothing is left to wait for.
    await chargeSessionTurns(id);
  }
  return deleted;
}
