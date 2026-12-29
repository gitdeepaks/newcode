import {
  type AgentDefinition,
  agentModel,
  type CodingModelId,
  type CustomAgent,
  getModeConfig,
  type Mode,
} from "newcode-ai";
import type { TrustedAgent } from "newcode-ai/client";

/**
 * Who works on one Turn: a Mode, or an agent from a file as it was when the
 * user said yes to it. It stays the same until the Turn is over.
 */
export type TurnAgent = {
  /** Of an agent from a file, its Base Mode. */
  mode: Mode;
  trusted: TrustedAgent | null;
};

export const definitionOf = ({ trusted }: TurnAgent): AgentDefinition | null =>
  trusted === null ? null : trusted.file.definition;

/** What a chat request says of an agent. Only a file with a yes gets here. */
export function agentForRequest({ file }: TrustedAgent): CustomAgent {
  return {
    kind: "custom",
    source: file.source,
    definition: file.definition,
  };
}

/** The model it works with, given the user's. */
export const modelOf = (
  { trusted }: TurnAgent,
  usersModelId: CodingModelId,
): CodingModelId =>
  trusted === null
    ? usersModelId
    : agentModel(agentForRequest(trusted), usersModelId).modelId;

/** Whether it can run commands, and so a slash command's too. */
export function hasBash(agent: TurnAgent): boolean {
  const tools: readonly string[] =
    definitionOf(agent)?.tools ?? getModeConfig(agent.mode).allowedTools;
  return tools.includes("bash");
}
