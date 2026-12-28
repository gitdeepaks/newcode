import {
  MessageRole,
  type Prisma,
  prisma,
  type Session,
  UsageKind,
} from "@newcode/db";
import {
  type CodingModelId,
  codingModelIdSchema,
  getSubagentConfig,
  type Mode,
  SUBAGENT_LIMITS,
  type SubagentName,
  subagentModelId,
  subagentSchema,
  subagentsIn,
} from "newcode-ai";
import { lockTurn } from "./billing";
import { lockIfLive, ownSession } from "./live-session";
import { toDbMode } from "./mode-mapping";

/** What a stored child session is: settled when it was created. */
export type ChildSession = {
  agent: SubagentName;
  mode: Mode;
  modelId: CodingModelId;
  /** Whose credits and budget it uses. */
  parent: Session;
  /** The parent's turn, which pays for it. */
  turnId: string;
};

/**
 * What a session is as a subagent's, or null for an ordinary one. Throws on
 * an agent or model this server doesn't know: it must never run as anything
 * else.
 */
export function childOf(
  session: Session & { parent: Session | null },
): ChildSession | null {
  const { parent, agent: name, agentModel, parentTurnId } = session;
  if (name === null) {
    return null;
  }
  if (parent === null || parentTurnId === null) {
    throw new Error(`child session ${session.id} has no parent turn`);
  }
  const agent = subagentSchema.parse(name);
  return {
    agent,
    mode: getSubagentConfig(agent).mode,
    modelId: codingModelIdSchema.parse(agentModel),
    parent,
    turnId: parentTurnId,
  };
}

/** Whether it is a subagent's that this server can't run, only show. */
export const isUnknownSubagent = ({ agent }: Session): boolean =>
  agent !== null && !subagentSchema.safeParse(agent).success;

/** How many more requests a child may make, by what is on record. */
export async function childRequestsLeft(
  sessionId: string,
  agent: SubagentName,
): Promise<number> {
  const made = await prisma.usageRecord.count({
    where: { sessionId, kind: UsageKind.reply },
  });
  return getSubagentConfig(agent).maxRequests - made;
}

export type ChildSessionResult =
  | { ok: true; id: string }
  | { ok: false; reason: "session_not_found" }
  /** Why not, for the parent's model to read. */
  | { ok: false; reason: "refused"; message: string };

const NOT_FOUND = { ok: false, reason: "session_not_found" } as const;
const refused = (message: string) =>
  ({ ok: false, reason: "refused", message }) as const;

/**
 * Makes the session a subagent works in (ADR-0002). What it is and may use
 * is settled here, once: nothing the client sends later changes it. Only an
 * ordinary session of the user's can have one, so a subagent can't start
 * another.
 */
export async function createChildSession({
  parentId,
  userId,
  turnId,
  agent,
  mode,
  modelId,
}: {
  parentId: string;
  userId: string;
  /** The parent's turn that starts it, and pays for it. */
  turnId: string;
  agent: SubagentName;
  /** The parent's, as of the reply that asked for the subagent. */
  mode: Mode;
  modelId: CodingModelId;
}): Promise<ChildSessionResult> {
  const parent = await prisma.session.findFirst({
    where: ownSession(parentId, userId),
    select: { id: true },
  });
  if (parent === null) {
    return NOT_FOUND;
  }
  if (!subagentsIn(mode).includes(agent)) {
    return refused(
      `${agent} isn't available in ${mode} mode. Use ${subagentsIn(mode).join(" or ")}.`,
    );
  }
  return prisma.$transaction(async (db) => {
    const latestPrompt = await db.message.findFirst({
      where: { sessionId: parentId, role: MessageRole.user },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (latestPrompt?.id !== turnId) {
      return refused("That turn is over, so it can't start a subagent.");
    }
    // The turn first, then the session: `recordReplyUsage` takes them in this
    // order too, often at this very moment, as the parent's reply ends.
    await createAndLockTurn(db, {
      id: turnId,
      sessionId: parentId,
      mode,
      modelId,
    });
    // Holds off a delete until this child is there to be deleted with it.
    if (!(await lockIfLive(db, parentId))) {
      return NOT_FOUND;
    }
    const started = await db.session.count({ where: { parentTurnId: turnId } });
    if (started >= SUBAGENT_LIMITS.perTurn) {
      return refused(
        `This turn has already started ${SUBAGENT_LIMITS.perTurn} subagents, the most it can. Go on with what you have.`,
      );
    }
    const { id } = await db.session.create({
      data: {
        userId,
        parentId,
        parentTurnId: turnId,
        agent,
        agentModel: subagentModelId(agent, modelId),
      },
      select: { id: true },
    });
    return { ok: true, id };
  });
}

/**
 * Locks the parent's turn, making its row first if it has none: that is
 * written when the parent's reply ends, and its subagents can start before.
 * A row that is there stays as it is.
 */
async function createAndLockTurn(
  db: Prisma.TransactionClient,
  {
    id,
    sessionId,
    mode,
    modelId,
  }: { id: string; sessionId: string; mode: Mode; modelId: CodingModelId },
): Promise<void> {
  await db.turn.createMany({
    data: [{ id, sessionId, mode: toDbMode(mode), model: modelId }],
    skipDuplicates: true,
  });
  await lockTurn(db, id);
}
