import {
  type CodingModelId,
  contextTokenBudget,
  getCodingModel,
  type MessageMetadata,
} from "newcode-ai";

/** From this share of the budget on, the meter warns. */
const WARNING_PERCENT = 80;

export type ContextMeterView = {
  context: string;
  tokens: string;
  cost: string;
  /** The next turn will probably compact the session. */
  nearlyFull: boolean;
};

/**
 * What the meter shows, e.g. `ctx 42% · 45.7k tok · $0.07`. The percentage
 * is of the model's context budget, so 100% is when the session compacts,
 * not when the model's window is full.
 */
export function contextMeterView(
  metadata: Pick<MessageMetadata, "contextTokens" | "sessionCostUsd">,
  modelId: CodingModelId,
): ContextMeterView {
  const budget = contextTokenBudget(getCodingModel(modelId));
  const percent = Math.round((metadata.contextTokens / budget) * 100);
  return {
    context: `ctx ${percent}%`,
    tokens: `${formatTokens(metadata.contextTokens)} tok`,
    cost: formatCost(metadata.sessionCostUsd),
    nearlyFull: percent >= WARNING_PERCENT,
  };
}

function formatTokens(tokens: number): string {
  return tokens < 1_000 ? `${tokens}` : `${(tokens / 1_000).toFixed(1)}k`;
}

function formatCost(usd: number): string {
  return usd > 0 && usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`;
}
