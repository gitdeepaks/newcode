import type { Prisma } from "@newcode/db";
import { z } from "zod";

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
