import type {
  FinishReason,
  LanguageModelUsage,
  TextStreamPart,
  ToolSet,
} from "ai";
import {
  addUsage,
  type CodingModelConfig,
  type MessageMetadata,
  type ModelCost,
  NO_USAGE,
  type TokenUsage,
  toTokenUsage,
  usageCostUsd,
} from "newcode-ai";

/** Parts that only arrive once the provider is answering a call. */
const ANSWER_PARTS = new Set([
  "reasoning-start",
  "reasoning-delta",
  "text-start",
  "text-delta",
  "tool-input-start",
  "tool-input-delta",
]);

const CHARS_PER_TOKEN = 4;

/**
 * Adds up one chat request's model calls. A reply spans many requests (one
 * per tool round-trip), so it starts from what the stored reply already
 * used and counts this request's share separately.
 */
export function createUsageMeter({
  model,
  previousUsage,
  sessionCredits,
  limitedBy,
  compactionId,
  context,
}: {
  model: CodingModelConfig;
  previousUsage: TokenUsage;
  /** The session's credits, given what this request has cost. */
  sessionCredits: (request: ModelCost) => number;
  /** What set how long a reply can get, if not the model itself. */
  limitedBy: "balance" | "budget" | null;
  compactionId: string | null;
  /** The size of the history sent, for calls that end without a count. */
  context: {
    tokens: number;
    /** How much of it earlier calls already sent, so is likely cached. */
    seenTokens: number;
  };
}) {
  let requestUsage = NO_USAGE;
  let callContext = context;
  /** The call under way, once the provider has started answering it. */
  let openCall: { outputChars: number } | null = null;

  function record(
    usage: LanguageModelUsage,
    finishReason: FinishReason,
  ): MessageMetadata {
    const call = toTokenUsage(usage, model);
    const contextTokens = call.inputTokens + call.outputTokens;
    requestUsage = addUsage(requestUsage, call);
    callContext = { tokens: contextTokens, seenTokens: contextTokens };
    openCall = null;
    return {
      usage: addUsage(previousUsage, requestUsage),
      contextTokens,
      sessionCredits: sessionCredits({
        modelId: model.id,
        costUsd: requestUsage.costUsd,
      }),
      ...(finishReason === "length"
        ? { cutOffBy: limitedBy === null ? "model_limit" : limitedBy }
        : {}),
      compactionId,
    };
  }

  return {
    /**
     * Watches every part of the stream. Returns the reply's new metadata
     * when a model call has finished.
     */
    track<TOOLS extends ToolSet>(
      part: TextStreamPart<TOOLS>,
    ): MessageMetadata | undefined {
      if (part.type === "finish-step") {
        return record(part.usage, part.finishReason);
      }
      if (ANSWER_PARTS.has(part.type)) {
        openCall ??= { outputChars: 0 };
        openCall.outputChars += streamedChars(part);
      }
      return undefined;
    },
    /** What this request's finished calls used. */
    requestUsage: () => requestUsage,
    /** What the whole reply has used so far. */
    messageUsage: () => addUsage(previousUsage, requestUsage),
    /**
     * An estimate for a call cut off after the provider began to answer:
     * it bills for one, but reports no count. Null if there is none. It
     * leans low: the system prompt and hidden reasoning aren't counted, and
     * history sent before is priced as cached.
     */
    interruptedUsage(): TokenUsage | null {
      if (openCall === null) {
        return null;
      }
      const tokens = {
        inputTokens: callContext.tokens,
        cachedInputTokens: Math.min(callContext.seenTokens, callContext.tokens),
        cacheWriteTokens: 0,
        outputTokens: Math.ceil(openCall.outputChars / CHARS_PER_TOKEN),
      };
      return {
        ...tokens,
        reasoningTokens: 0,
        costUsd: usageCostUsd(model.pricing, tokens),
      };
    },
  };
}

function streamedChars<TOOLS extends ToolSet>(
  part: TextStreamPart<TOOLS>,
): number {
  switch (part.type) {
    case "text-delta":
    case "reasoning-delta":
      return part.text.length;
    case "tool-input-delta":
      return part.delta.length;
    default:
      return 0;
  }
}
