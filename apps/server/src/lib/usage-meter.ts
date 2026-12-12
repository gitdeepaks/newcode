import type { LanguageModelUsage } from "ai";
import {
  addUsage,
  type CodingModelConfig,
  type MessageMetadata,
  NO_USAGE,
  type TokenUsage,
  toTokenUsage,
} from "newcode-ai";

/**
 * Adds up one chat request's model calls. A reply spans many requests (one
 * per tool round-trip), so it starts from what the stored reply already
 * used and counts this request's share separately.
 */
export function createUsageMeter({
  model,
  previousUsage,
  previousSessionCostUsd,
  compactionId,
}: {
  model: CodingModelConfig;
  previousUsage: TokenUsage;
  previousSessionCostUsd: number;
  compactionId: string | null;
}) {
  let requestUsage = NO_USAGE;

  return {
    /** Counts a finished model call; returns the reply's new metadata. */
    record(usage: LanguageModelUsage): MessageMetadata {
      const call = toTokenUsage(usage, model);
      requestUsage = addUsage(requestUsage, call);
      return {
        usage: addUsage(previousUsage, requestUsage),
        contextTokens: call.inputTokens + call.outputTokens,
        sessionCostUsd: previousSessionCostUsd + requestUsage.costUsd,
        compactionId,
      };
    },
    /** What this request alone used. */
    requestUsage: () => requestUsage,
    /** What the whole reply has used so far. */
    messageUsage: () => addUsage(previousUsage, requestUsage),
  };
}
