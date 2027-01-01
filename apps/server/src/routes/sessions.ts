import { zValidator } from "@hono/zod-validator";
import { MessageRole, prisma, toJsonPayload } from "@newcode/db";
import { Hono } from "hono";
import {
  availableCodingModelIdSchema,
  checksSchema,
  isEmptyMessage,
  MAX_TITLE_CHARS,
  modeSchema,
  startableSubagentSchema,
  withCallsAnswered,
} from "newcode-ai";
import { z } from "zod";
import { sessionSpentCredits } from "../lib/billing";
import { chatErrorStatus } from "../lib/chat-stream";
import { createChildSession } from "../lib/child-session";
import { forkSession } from "../lib/fork-session";
import {
  deleteSession,
  liveSession,
  ownSession,
  writeIfLive,
} from "../lib/live-session";
import { fromDbMode } from "../lib/mode-mapping";
import { withReplyLabels } from "../lib/reply-labels";
import {
  SESSION_TITLE_SELECT,
  sessionTitle,
  writeSessionTitle,
} from "../lib/session-title";
import type { AuthVariables } from "../middleware/auth";

/** Fits the database's integer column, with room to spare. */
const MAX_BUDGET_CREDITS = 1_000_000;

const sessionParamSchema = z.object({ id: z.string().min(1) });
const messageParamSchema = sessionParamSchema.extend({
  messageId: z.string().min(1),
});
const storedPartsSchema = z.looseObject({ parts: z.array(z.unknown()) });
const renameRequestSchema = z.object({
  title: z.string().trim().min(1).max(MAX_TITLE_CHARS),
});
const forkRequestSchema = z.object({
  /** One of the user's messages: the copy ends with the reply to it. */
  upToMessageId: z.string().min(1).optional(),
});
const subagentRequestSchema = z.object({
  /** A name of newcode's own, or a whole Agent File. */
  agent: startableSubagentSchema,
  /** The parent's turn: the id of the user message that started it. */
  turnId: z.string().min(1),
  mode: modeSchema,
  modelId: availableCodingModelIdSchema,
});
const budgetRequestSchema = z.object({
  /** Null removes the budget. */
  budgetCredits: z.number().int().positive().max(MAX_BUDGET_CREDITS).nullable(),
});

export const sessionRoutes = new Hono<AuthVariables>()
  .get("/", async (c) => {
    const userId = c.get("userId");

    const sessions = await prisma.session.findMany({
      // Opening a chat makes a session, also if nothing is ever sent in it.
      where: { userId, deletedAt: null, agent: null, messages: { some: {} } },
      orderBy: { updatedAt: "desc" },
      select: { id: true, updatedAt: true, ...SESSION_TITLE_SELECT },
    });

    return c.json({
      sessions: sessions.map((session) => ({
        id: session.id,
        title: sessionTitle(session),
        updatedAt: session.updatedAt,
      })),
    });
  })
  .post("/", async (c) => {
    const userId = c.get("userId");

    const session = await prisma.session.create({ data: { userId } });
    return c.json({ id: session.id }, 201);
  })
  .patch(
    "/:id",
    zValidator("param", sessionParamSchema),
    zValidator("json", renameRequestSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { title } = c.req.valid("json");
      const { count } = await prisma.session.updateMany({
        where: ownSession(id, c.get("userId")),
        data: { title },
      });
      if (count === 0) {
        return c.json({ error: "Session not found" }, 404);
      }
      return c.json({ title }, 200);
    },
  )
  .delete("/:id", zValidator("param", sessionParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    // Its messages go; its turns and usage stay to be charged, and its forks.
    if (!(await deleteSession(id, c.get("userId")))) {
      return c.json({ error: "Session not found" }, 404);
    }
    return c.json({ deleted: true }, 200);
  })
  .post(
    "/:id/fork",
    zValidator("param", sessionParamSchema),
    zValidator("json", forkRequestSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const fork = await forkSession({
        sessionId: id,
        userId: c.get("userId"),
        upToMessageId: c.req.valid("json").upToMessageId,
      });
      if (!fork.ok) {
        return fork.reason === "session_not_found"
          ? c.json({ error: "Session not found" }, 404)
          : c.json({ error: "Message not found" }, 404);
      }
      return c.json({ id: fork.id }, 201);
    },
  )
  // The child session a `task` call works in; the CLI then chats in it.
  .post(
    "/:id/subagents",
    zValidator("param", sessionParamSchema),
    zValidator("json", subagentRequestSchema),
    async (c) => {
      const child = await createChildSession({
        parentId: c.req.valid("param").id,
        userId: c.get("userId"),
        ...c.req.valid("json"),
      });
      if (child.ok) {
        return c.json({ id: child.id }, 201);
      }
      return child.reason === "session_not_found"
        ? c.json({ error: "Session not found" }, 404)
        : c.json({ error: "Refused", message: child.message }, 409);
    },
  )
  // After the first turn: the CLI asks, and a session with a title keeps it.
  .post("/:id/title", zValidator("param", sessionParamSchema), async (c) => {
    const result = await writeSessionTitle({
      sessionId: c.req.valid("param").id,
      userId: c.get("userId"),
      abortSignal: c.req.raw.signal,
    });
    if (result.ok) {
      return c.json({ title: result.title }, 200);
    }
    if (result.reason === "session_not_found") {
      return c.json({ error: "Session not found" }, 404);
    }
    return c.json(result.refusal, chatErrorStatus(result.refusal));
  })
  .get("/:id/messages", zValidator("param", sessionParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const userId = c.get("userId");

    const session = await prisma.session.findFirst({
      where: liveSession(id, userId),
    });
    if (!session) {
      return c.json({ error: "Session not found" }, 404);
    }

    const records = await prisma.message.findMany({
      where: { sessionId: id },
      orderBy: { createdAt: "asc" },
    });

    // Stored payloads are written by the chat route after passing through
    // `safeValidateUIMessages`, so they're already valid `CodingAgentUIMessage`
    // shapes. The CLI re-validates on receipt — that's where the typed
    // narrowing lands (Hono RPC's JSON serialization widens the union).
    // Older rows can hold an empty message from a turn cancelled before its
    // first chunk; filter here, not in the CLI, so every returned field stays
    // aligned by index.
    const stored = records
      .filter((m) => !isEmptyMessage(m.payload))
      .map((m) => ({ ...m, mode: fromDbMode(m.mode) }));
    const payloads = withReplyLabels(stored).map(withCallsAnswered);
    return c.json({
      /** Set on a subagent's session, which is only to read. */
      subagent:
        session.agent === null || session.parentId === null
          ? null
          : { agent: session.agent, parentId: session.parentId },
      messages: stored.map((m, index) => ({
        payload: payloads[index],
        // For CLIs before v0.6.0, which keep these beside the messages.
        mode: m.mode,
        model: m.model,
        createdAt: m.createdAt.toISOString(),
      })),
    });
  })
  // What checking a turn came to. The CLI learns it after the reply is stored,
  // and a turn that passes makes no further chat request to bring it along.
  .post(
    "/:id/messages/:messageId/checks",
    zValidator("param", messageParamSchema),
    zValidator("json", checksSchema),
    async (c) => {
      const { id, messageId } = c.req.valid("param");
      const message = await prisma.message.findFirst({
        where: {
          id: messageId,
          role: MessageRole.assistant,
          session: ownSession(id, c.get("userId")),
        },
        select: { payload: true },
      });
      const payload = storedPartsSchema.safeParse(message?.payload);
      if (!payload.success) {
        return c.json({ error: "Reply not found" }, 404);
      }
      const stored = await writeIfLive(id, (db) =>
        db.message.update({
          where: { id: messageId },
          data: {
            payload: toJsonPayload({
              ...payload.data,
              parts: [
                ...payload.data.parts,
                { type: "data-checks", data: c.req.valid("json") },
              ],
            }),
          },
        }),
      );
      if (stored === null) {
        return c.json({ error: "Reply not found" }, 404);
      }
      return c.json({ stored: true }, 200);
    },
  )
  .get("/:id/budget", zValidator("param", sessionParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const session = await prisma.session.findFirst({
      where: ownSession(id, c.get("userId")),
      select: { budgetCredits: true },
    });
    if (!session) {
      return c.json({ error: "Session not found" }, 404);
    }
    return c.json(
      {
        budgetCredits: session.budgetCredits,
        spentCredits: await sessionSpentCredits(id),
      },
      200,
    );
  })
  .put(
    "/:id/budget",
    zValidator("param", sessionParamSchema),
    zValidator("json", budgetRequestSchema),
    async (c) => {
      const { id } = c.req.valid("param");
      const { budgetCredits } = c.req.valid("json");
      const { count } = await prisma.session.updateMany({
        where: ownSession(id, c.get("userId")),
        data: { budgetCredits },
      });
      if (count === 0) {
        return c.json({ error: "Session not found" }, 404);
      }
      return c.json(
        { budgetCredits, spentCredits: await sessionSpentCredits(id) },
        200,
      );
    },
  );
