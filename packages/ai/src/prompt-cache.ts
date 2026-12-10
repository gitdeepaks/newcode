import type { ModelMessage, SystemModelMessage } from "ai";

/** Anthropic's 5-minute prompt-cache breakpoint. */
const CACHE_BREAKPOINT: { type: "ephemeral" } = { type: "ephemeral" };

/**
 * The system prompt as a cache breakpoint. Anthropic renders tools before
 * the system prompt, so this caches both: they are identical for every
 * request in a mode.
 */
export function cachedSystemPrompt(content: string): SystemModelMessage {
  return {
    role: "system",
    content,
    providerOptions: { anthropic: { cacheControl: CACHE_BREAKPOINT } },
  };
}

/**
 * Marks the last message as a cache breakpoint. Each step then writes the
 * cache that the next step, or the CLI's next round-trip, reads: a request
 * only ever appends to the previous one, so everything up to here is
 * stable.
 */
export function withLastMessageCached(
  messages: readonly ModelMessage[],
): ModelMessage[] {
  const last = messages.at(-1);
  if (last === undefined) {
    return [];
  }
  return [
    ...messages.slice(0, -1),
    {
      ...last,
      providerOptions: {
        ...last.providerOptions,
        anthropic: {
          ...last.providerOptions?.anthropic,
          cacheControl: CACHE_BREAKPOINT,
        },
      },
    },
  ];
}
