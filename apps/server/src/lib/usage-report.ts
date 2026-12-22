import { prisma } from "@newcode/db";
import { codingModelIdSchema, getCodingModel } from "newcode-ai";
import { SESSION_TITLE_SELECT, sessionTitle } from "./session-title";

const REPORT_DAYS = 7;
const MAX_SESSIONS = 5;

export type UsageReport = {
  days: number;
  /** What all turns came to, in credits. */
  totalCredits: number;
  /** Dearest first. */
  models: { label: string; credits: number }[];
  /** The dearest few, dearest first. */
  sessions: { id: string; title: string | null; credits: number }[];
};

/**
 * What the user's turns over the last week came to, and where it went. Adds
 * up turns, not model calls, so it agrees with what they are charged.
 */
export async function recentUsage(userId: string): Promise<UsageReport> {
  const since = new Date(Date.now() - REPORT_DAYS * 24 * 60 * 60_000);
  const where = { session: { userId }, createdAt: { gte: since } };
  const [byModel, bySession] = await Promise.all([
    prisma.turn.groupBy({
      by: ["model"],
      where,
      _sum: { credits: true },
      orderBy: { _sum: { credits: "desc" } },
    }),
    prisma.turn.groupBy({
      by: ["sessionId"],
      where,
      _sum: { credits: true },
      orderBy: { _sum: { credits: "desc" } },
      take: MAX_SESSIONS,
    }),
  ]);
  const sessions = await prisma.session.findMany({
    where: { id: { in: bySession.map(({ sessionId }) => sessionId) } },
    select: { id: true, deletedAt: true, ...SESSION_TITLE_SELECT },
  });
  // What a deleted session cost is still the user's, so it stays here.
  const titles = new Map(
    sessions.map((session) => [
      session.id,
      session.deletedAt === null ? sessionTitle(session) : "Deleted session",
    ]),
  );

  const models = byModel.map(({ model, _sum }) => ({
    label: modelLabel(model),
    credits: Number(_sum.credits),
  }));
  return {
    days: REPORT_DAYS,
    totalCredits: models.reduce((sum, { credits }) => sum + credits, 0),
    models,
    sessions: bySession.map(({ sessionId, _sum }) => ({
      id: sessionId,
      title: titles.get(sessionId) ?? null,
      credits: Number(_sum.credits),
    })),
  };
}

/** A model that has since left the registry is shown by its id. */
function modelLabel(id: string): string {
  const known = codingModelIdSchema.safeParse(id);
  return known.success ? getCodingModel(known.data).label : id;
}
