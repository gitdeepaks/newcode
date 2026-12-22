import { zValidator } from "@hono/zod-validator";
import { MessageRole, prisma, toJsonPayload } from "@newcode/db";
import { Hono } from "hono";
import { checksSchema, isEmptyMessage } from "newcode-ai";
import { z } from "zod";
import { sessionSpentCredits } from "../lib/billing";
import { fromDbMode } from "../lib/mode-mapping";
import { withReplyLabels } from "../lib/reply-labels";
import { SESSION_TITLE_SELECT, sessionTitle } from "../lib/session-title";
import type { AuthVariables } from "../middleware/auth";

/** Fits the database's integer column, with room to spare. */
const MAX_BUDGET_CREDITS = 1_000_000;

const sessionParamSchema = z.object({ id: z.string().min(1) });
const messageParamSchema = sessionParamSchema.extend({
  messageId: z.string().min(1),
});
const storedPartsSchema = z.looseObject({ parts: z.array(z.unknown()) });
const budgetRequestSchema = z.object({
  /** Null removes the budget. */
  budgetCredits: z.number().int().positive().max(MAX_BUDGET_CREDITS).nullable(),
});

export const sessionRoutes = new Hono<AuthVariables>()
  .get("/", async (c) => {
    const userId = c.get("userId");

    const sessions = await prisma.session.findMany({
      // Opening a chat makes a session, also if nothing is ever sent in it.
      where: { userId, messages: { some: {} } },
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
  .get("/:id/messages", zValidator("param", sessionParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const userId = c.get("userId");

    const session = await prisma.session.findFirst({ where: { id, userId } });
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
    const payloads = withReplyLabels(stored);
    return c.json({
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
          session: { id, userId: c.get("userId") },
        },
        select: { payload: true },
      });
      const payload = storedPartsSchema.safeParse(message?.payload);
      if (!payload.success) {
        return c.json({ error: "Reply not found" }, 404);
      }
      await prisma.message.update({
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
      });
      return c.json({ stored: true }, 200);
    },
  )
  .get("/:id/budget", zValidator("param", sessionParamSchema), async (c) => {
    const { id } = c.req.valid("param");
    const session = await prisma.session.findFirst({
      where: { id, userId: c.get("userId") },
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
        where: { id, userId: c.get("userId") },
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
