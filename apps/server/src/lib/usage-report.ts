import { prisma } from "@newcode/db";
import { codingModelIdSchema, getCodingModel } from "newcode-ai";
import { SESSION_TITLE_SELECT, sessionTitle } from "./session-title";

const REPORT_DAYS = 7;
const MAX_SESSIONS = 5;

export type UsageReport = {
  days: number;
  /** What all model calls cost, in USD. */
  totalCostUsd: number;
  /** Dearest first. */
  models: { label: string; costUsd: number }[];
  /** The dearest few, dearest first. */
  sessions: { id: string; title: string | null; costUsd: number }[];
};

/** What the user's model calls cost over the last week, and where it went. */
export async function recentUsage(userId: string): Promise<UsageReport> {
  const since = new Date(Date.now() - REPORT_DAYS * 24 * 60 * 60_000);
  const where = { session: { userId }, createdAt: { gte: since } };
  const [byModel, bySession] = await Promise.all([
    prisma.usageRecord.groupBy({
      by: ["model"],
      where,
      _sum: { costUsd: true },
      orderBy: { _sum: { costUsd: "desc" } },
    }),
    prisma.usageRecord.groupBy({
      by: ["sessionId"],
      where,
      _sum: { costUsd: true },
      orderBy: { _sum: { costUsd: "desc" } },
      take: MAX_SESSIONS,
    }),
  ]);
  const sessions = await prisma.session.findMany({
    where: { id: { in: bySession.map(({ sessionId }) => sessionId) } },
    select: { id: true, ...SESSION_TITLE_SELECT },
  });
  const titles = new Map(
    sessions.map((session) => [session.id, sessionTitle(session)]),
  );

  const models = byModel.map(({ model, _sum }) => ({
    label: modelLabel(model),
    costUsd: Number(_sum.costUsd),
  }));
  return {
    days: REPORT_DAYS,
    totalCostUsd: models.reduce((sum, { costUsd }) => sum + costUsd, 0),
    models,
    sessions: bySession.map(({ sessionId, _sum }) => ({
      id: sessionId,
      title: titles.get(sessionId) ?? null,
      costUsd: Number(_sum.costUsd),
    })),
  };
}

/** A model that has since left the registry is shown by its id. */
function modelLabel(id: string): string {
  const known = codingModelIdSchema.safeParse(id);
  return known.success ? getCodingModel(known.data).label : id;
}
