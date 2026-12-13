import {
  affordableReplyTokens,
  type CodingModelId,
  getCodingModel,
  MIN_REPLY_TOKENS,
} from "newcode-ai";

/**
 * What to warn about before a turn, given what the user can still spend, or
 * null. The server sets the actual limit; this predicts it.
 */
export function balanceNotice({
  modelId,
  contextTokens,
  spendableCredits,
}: {
  modelId: CodingModelId;
  contextTokens: number;
  spendableCredits: number;
}): string | null {
  const model = getCodingModel(modelId);
  const replyTokens = affordableReplyTokens({
    model,
    contextTokens,
    credits: spendableCredits,
  });
  if (replyTokens >= model.limits.maxOutputTokens) {
    return null;
  }
  return replyTokens < MIN_REPLY_TOKENS
    ? `Not enough credits for ${model.label}. Top up with /upgrade, or switch with /model.`
    : "Low balance: replies may be shorter. Top up to continue.";
}
