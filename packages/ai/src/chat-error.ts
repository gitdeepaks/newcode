import { z } from "zod";
import { formatCredits } from "./credits";

/**
 * Why a chat request failed, as the server reports it and the CLI shows
 * it. Pre-stream failures come back as this JSON with a matching HTTP
 * status; failures mid-stream arrive as the same JSON in the stream's error
 * text.
 */
export const chatErrorSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("rate_limited"),
    /** From the provider's `retry-after`; null when it sent none. */
    retryAfterSeconds: z.number().nonnegative().nullable(),
    message: z.string(),
  }),
  z.object({ kind: z.literal("overloaded"), message: z.string() }),
  z.object({ kind: z.literal("timeout"), message: z.string() }),
  z.object({ kind: z.literal("context_overflow"), message: z.string() }),
  z.object({ kind: z.literal("auth"), message: z.string() }),
  z.object({
    kind: z.literal("insufficient_credits"),
    requiredCredits: z.number().int().positive(),
    /** What the user can still spend. Below zero after an overdraft. */
    remainingCredits: z.number(),
    message: z.string(),
  }),
  z.object({
    kind: z.literal("budget_exceeded"),
    budgetCredits: z.number().int().positive(),
    spentCredits: z.number().int().nonnegative(),
    message: z.string(),
  }),
  z.object({ kind: z.literal("unknown"), message: z.string() }),
]);

export type ChatError = z.infer<typeof chatErrorSchema>;

/** Reads a ChatError from an error message; null if it holds none. */
export function parseChatError(message: string): ChatError | null {
  try {
    const parsed = chatErrorSchema.safeParse(JSON.parse(message));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A toast's title and next step for each kind of failure. */
export function describeChatError(error: ChatError): {
  title: string;
  description: string;
} {
  switch (error.kind) {
    case "rate_limited":
      return {
        title: "Rate limited",
        description: `The model provider is limiting requests. Try again ${
          error.retryAfterSeconds === null
            ? "in a minute"
            : `in ${formatWait(error.retryAfterSeconds)}`
        }, or switch models with /model.`,
      };
    case "overloaded":
      return {
        title: "Model provider overloaded",
        description:
          "The model provider is busy or failing. Try again in a moment, or switch models with /model.",
      };
    case "timeout":
      return {
        title: "Model provider stopped responding",
        description:
          "The request was stopped after the model provider went silent. Send your message again, or switch models with /model.",
      };
    case "context_overflow":
      return {
        title: "Conversation too long",
        description:
          "This conversation no longer fits the model's context window. Run /compact to summarize it, or start a new session with /new.",
      };
    case "auth":
      return {
        title: "Provider key rejected",
        description:
          "The server's API key for this model was rejected; it needs fixing on the server. Switch models with /model meanwhile.",
      };
    case "insufficient_credits":
      return {
        title: "Insufficient credits",
        description: `This needs ${formatCredits(error.requiredCredits)} available and you have ${Math.max(0, Math.floor(error.remainingCredits))}. You are only charged for what a turn uses. Run /upgrade to buy more, or switch to a cheaper model with /model.`,
      };
    case "budget_exceeded":
      return {
        title: "Session budget reached",
        description: `This session has spent ${error.spentCredits} of its ${formatCredits(error.budgetCredits)}. Raise the budget with /budget, or remove it with /budget off.`,
      };
    case "unknown":
      return {
        title: "Message was not sent",
        description: error.message.trim()
          ? `The chat API stopped the request: ${error.message.trim()}`
          : "The chat API failed without returning a reason. Check the server logs and try again.",
      };
  }
}

function formatWait(seconds: number): string {
  if (seconds < 60) {
    return `${Math.ceil(seconds)} s`;
  }
  return `${Math.ceil(seconds / 60)} min`;
}
