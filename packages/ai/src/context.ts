import { type ModelMessage, pruneMessages } from "ai";

/** The most model messages one agent request sees. */
export const AGENT_CONTEXT_MAX_MODEL_MESSAGES = 12;

/**
 * The model context for one agent request. Drops reasoning, and tool calls
 * older than the last two messages, then keeps the last 12 messages.
 *
 * This window is known defect C1: after about six tool calls the user's
 * original request falls out of context. The chat routes and the eval harness
 * share this function, so the eval measures what users get. Day 2 replaces it
 * with a token-budgeted `buildModelContext`.
 */
export function pruneAgentContext(messages: ModelMessage[]): ModelMessage[] {
  return pruneMessages({
    messages,
    reasoning: "all",
    toolCalls: "before-last-2-messages",
  }).slice(-AGENT_CONTEXT_MAX_MODEL_MESSAGES);
}
