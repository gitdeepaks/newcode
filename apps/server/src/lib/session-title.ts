import {
  MessageRole,
  type Prisma,
  prisma,
  SessionEventKind,
} from "@newcode/db";
import {
  estimateTokens,
  generateSessionTitle,
  suggestionModel,
  TITLE_REPLY_TOKENS,
} from "newcode-ai/server";
import { z } from "zod";
import { admitSideCall, type Refusal, recordSideUsage } from "./billing";
import { liveSession } from "./live-session";

const messagePreviewPayloadSchema = z.object({
  parts: z.array(
    z.object({
      type: z.literal("text"),
      text: z.string().trim().min(1),
    }),
  ),
});

/** What a title needs to know about a session. Spread into a `select`. */
export const SESSION_TITLE_SELECT = {
  title: true,
  messages: {
    where: { role: "user" },
    orderBy: { createdAt: "asc" },
    take: 1,
    select: { payload: true },
  },
} satisfies Prisma.SessionSelect;

/** A session's own title, or its first prompt. Null for an empty session. */
export function sessionTitle(session: {
  title: string | null;
  messages: { payload: unknown }[];
}): string | null {
  const { title } = session;
  if (title && title !== "Session") {
    return title;
  }
  const firstPrompt = messagePreviewPayloadSchema.safeParse(
    session.messages[0]?.payload,
  );
  return firstPrompt.success
    ? (firstPrompt.data.parts[0]?.text ?? title)
    : title;
}

const textPartsSchema = z.object({
  parts: z.array(z.looseObject({ type: z.string(), text: z.unknown() })),
});

/** The text of a stored message, its parts joined. */
function textOf(payload: unknown): string {
  const parsed = textPartsSchema.safeParse(payload);
  return parsed.success
    ? parsed.data.parts
        .flatMap(({ type, text }) =>
          type === "text" && typeof text === "string" ? [text] : [],
        )
        .join("\n")
        .trim()
    : "";
}

export type TitleResult =
  | { ok: true; title: string | null }
  | { ok: false; reason: "session_not_found" }
  | { ok: false; reason: "refused"; refusal: Refusal };

/**
 * Names a session after its first prompt and the reply to it, with the
 * cheap model, and records what that cost. A session with a title keeps it,
 * also one the user gave while the name was being written; so asking again
 * costs nothing. Null if there is nothing to name it from, or the model
 * failed.
 */
export async function writeSessionTitle({
  sessionId,
  userId,
  abortSignal,
}: {
  sessionId: string;
  userId: string;
  abortSignal: AbortSignal;
}): Promise<TitleResult> {
  const session = await prisma.session.findFirst({
    where: liveSession(sessionId, userId),
    select: { id: true, userId: true, budgetCredits: true, title: true },
  });
  if (session === null) {
    return { ok: false, reason: "session_not_found" };
  }
  if (session.title !== null && session.title !== "Session") {
    return { ok: true, title: session.title };
  }
  const [first, reply] = await Promise.all(
    [MessageRole.user, MessageRole.assistant].map((role) =>
      prisma.message.findFirst({
        where: { sessionId, role },
        orderBy: { createdAt: "asc" },
        select: { payload: true },
      }),
    ),
  );
  const prompt = textOf(first?.payload);
  if (prompt === "") {
    return { ok: true, title: null };
  }
  const replyText = textOf(reply?.payload);
  const admission = await admitSideCall(session, {
    model: suggestionModel,
    contextTokens: estimateTokens([
      { role: "user", content: `${prompt}\n${replyText}` },
    ]),
    replyTokens: TITLE_REPLY_TOKENS,
  });
  if (!admission.ok) {
    return { ok: false, reason: "refused", refusal: admission.refusal };
  }

  try {
    const { title, usage } = await generateSessionTitle({
      prompt,
      reply: replyText,
      abortSignal,
    });
    await prisma.$transaction(async (db) => {
      await recordSideUsage(db, sessionId, "title", {
        modelId: suggestionModel.id,
        usage,
      });
      if (title !== "") {
        await db.session.updateMany({
          where: {
            id: sessionId,
            deletedAt: null,
            OR: [{ title: null }, { title: "Session" }],
          },
          data: { title },
        });
      }
    });
    const stored = await prisma.session.findUnique({
      where: { id: sessionId },
      select: { title: true },
    });
    return { ok: true, title: stored?.title ?? null };
  } catch (error) {
    await prisma.sessionEvent.create({
      data: {
        sessionId,
        kind: SessionEventKind.stream_error,
        payload: {
          message: error instanceof Error ? error.message : String(error),
          source: "title",
        },
      },
    });
    return { ok: true, title: null };
  }
}
