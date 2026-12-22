import { MessageRole, prisma, toJsonPayload } from "@newcode/db";
import { generateId } from "ai";
import { isEmptyMessage } from "newcode-ai";
import { z } from "zod";
import { liveSession } from "./live-session";
import { SESSION_TITLE_SELECT, sessionTitle } from "./session-title";

/** The longest title a session can have. */
export const MAX_TITLE_CHARS = 120;

/** The ids a stored message refers to messages by. */
const storedIdsSchema = z.looseObject({
  id: z.string(),
  metadata: z
    .looseObject({
      compactionId: z.string().nullable().optional(),
      compaction: z
        .looseObject({
          keepFrom: z.looseObject({ messageId: z.string() }),
        })
        .optional(),
    })
    .optional(),
});

export type ForkResult =
  | { ok: true; id: string }
  | { ok: false; reason: "session_not_found" | "message_not_found" };

/**
 * A new session with a copy of another's history: all of it, or up to the
 * reply to one of the user's messages. Each message gets a new id, and what
 * refers to one is pointed at its copy. Turns and usage stay with the
 * original: the fork starts with nothing spent, and its own `/undo` record.
 */
export async function forkSession({
  sessionId,
  userId,
  upToMessageId,
}: {
  sessionId: string;
  userId: string;
  /** One of the user's messages. Without it, the whole history. */
  upToMessageId?: string | undefined;
}): Promise<ForkResult> {
  const parent = await prisma.session.findFirst({
    where: liveSession(sessionId, userId),
    select: { id: true, ...SESSION_TITLE_SELECT },
  });
  if (parent === null) {
    return { ok: false, reason: "session_not_found" };
  }
  const records = (
    await prisma.message.findMany({
      where: { sessionId },
      orderBy: { createdAt: "asc" },
    })
  ).filter((record) => !isEmptyMessage(record.payload));

  let end = records.length;
  if (upToMessageId !== undefined) {
    const from = records.findIndex(
      ({ id, role }) => id === upToMessageId && role === MessageRole.user,
    );
    if (from === -1) {
      return { ok: false, reason: "message_not_found" };
    }
    const next = records.findIndex(
      ({ role }, index) => index > from && role === MessageRole.user,
    );
    end = next === -1 ? records.length : next;
  }
  const copied = records.slice(0, end);
  const newIds = new Map(copied.map(({ id }) => [id, generateId()]));

  const id = generateId();
  const title = `${sessionTitle(parent) ?? "Session"} (fork)`;
  await prisma.$transaction([
    prisma.session.create({
      data: {
        id,
        userId,
        parentId: parent.id,
        title:
          title.length > MAX_TITLE_CHARS
            ? `${title.slice(0, MAX_TITLE_CHARS - 8).trimEnd()}… (fork)`
            : title,
      },
    }),
    prisma.message.createMany({
      data: copied.map((record) => ({
        id: newIds.get(record.id) ?? generateId(),
        sessionId: id,
        role: record.role,
        mode: record.mode,
        model: record.model,
        payload: toJsonPayload(withNewIds(record.payload, newIds)),
        ...(record.usage === null
          ? {}
          : { usage: toJsonPayload(record.usage) }),
        // Kept, so the order and the replies' durations are too.
        createdAt: record.createdAt,
      })),
    }),
  ]);
  return { ok: true, id };
}

/** A stored message, with its ids and those it refers to swapped. */
function withNewIds(payload: unknown, newIds: ReadonlyMap<string, string>) {
  const stored = storedIdsSchema.safeParse(payload);
  if (!stored.success) {
    return payload;
  }
  const swap = (id: string) => newIds.get(id) ?? id;
  const { metadata } = stored.data;
  return {
    ...stored.data,
    id: swap(stored.data.id),
    ...(metadata === undefined
      ? {}
      : {
          metadata: {
            ...metadata,
            ...(typeof metadata.compactionId === "string"
              ? { compactionId: swap(metadata.compactionId) }
              : {}),
            ...(metadata.compaction === undefined
              ? {}
              : {
                  compaction: {
                    ...metadata.compaction,
                    keepFrom: {
                      ...metadata.compaction.keepFrom,
                      messageId: swap(metadata.compaction.keepFrom.messageId),
                    },
                  },
                }),
          },
        }),
  };
}
