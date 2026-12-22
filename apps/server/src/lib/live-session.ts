import { type Prisma, prisma } from "@newcode/db";
import { chargeSessionTurns } from "./billing";

/**
 * Finds a session its user hasn't deleted. Every query that answers the user
 * about a session goes through it; billing alone sees deleted ones.
 */
export function liveSession(id: string, userId: string) {
  return { id, userId, deletedAt: null } satisfies Prisma.SessionWhereInput;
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

/**
 * Deletes a session for its user: its messages and title go, and it is found
 * no more. Its turns and usage stay, as what they cost is the user's to pay:
 * its open turns are charged now, and any Polar misses, with the user's next
 * turn. False if the user has no such session.
 */
export async function deleteSession(
  id: string,
  userId: string,
): Promise<boolean> {
  const deleted = await prisma.$transaction(async (db) => {
    const owned = await db.session.count({ where: liveSession(id, userId) });
    if (owned === 0 || !(await lockIfLive(db, id))) {
      return false;
    }
    await db.session.update({
      where: { id },
      // The title was written from the conversation, so it goes too.
      data: { deletedAt: new Date(), title: null },
    });
    await db.message.deleteMany({ where: { sessionId: id } });
    return true;
  });
  if (deleted) {
    // It can't take another turn, so nothing is left to wait for.
    await chargeSessionTurns(id);
  }
  return deleted;
}
