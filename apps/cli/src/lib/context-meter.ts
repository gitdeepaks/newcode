import {
  type CodingModelId,
  contextTokenBudget,
  formatCredits,
  getCodingModel,
  type MessageMetadata,
} from "newcode-ai";

/** From this share of the budget on, the meter warns. */
const WARNING_PERCENT = 80;

export type ContextMeterView = {
  context: string;
  tokens: string;
  /** Null for a session last used before credits were counted. */
  cost: string | null;
  /** The next turn will probably compact the session. */
  nearlyFull: boolean;
};

/**
 * What the meter shows, e.g. `ctx 42% · 45.7k tok · 12 credits`. The percentage
 * is of the model's context budget, so 100% is when the session compacts,
 * not when the model's window is full.
 */
export function contextMeterView(
  metadata: Pick<MessageMetadata, "contextTokens" | "sessionCredits">,
  modelId: CodingModelId,
): ContextMeterView {
  const budget = contextTokenBudget(getCodingModel(modelId));
  const percent = Math.round((metadata.contextTokens / budget) * 100);
  return {
    context: `ctx ${percent}%`,
    tokens: `${formatTokens(metadata.contextTokens)} tok`,
    cost:
      metadata.sessionCredits === undefined
        ? null
        : formatCredits(metadata.sessionCredits),
    nearlyFull: percent >= WARNING_PERCENT,
  };
}

function formatTokens(tokens: number): string {
  return tokens < 1_000 ? `${tokens}` : `${(tokens / 1_000).toFixed(1)}k`;
}
