import {
  type AgentDefinition,
  agentModel,
  type CodingModelId,
  type CustomAgent,
  getModeConfig,
  type ListedSubagent,
  MAX_LISTED_SUBAGENTS,
  type Mode,
  subagentTraits,
  whyNotStartable,
} from "newcode-ai";
import type { LoadedAgent, TrustedAgent } from "newcode-ai/client";

export type MainAgent = {
  /** Of an agent from a file, its Base Mode. */
  mode: Mode;
  trusted: TrustedAgent | null;
};

/**
 * Who works on one Turn: a Mode, or an agent from a file as it was when the
 * user said yes to it. It stays the same until the Turn is over.
 */
export type TurnAgent = MainAgent & {
  /** From files, each as the user allowed it: those that `task` can start. */
  subagents: readonly TrustedAgent[];
};

export const definitionOf = ({ trusted }: TurnAgent): AgentDefinition | null =>
  trusted === null ? null : trusted.file.definition;

/** What a request says of an agent. Only a file with a yes gets here. */
export const agentForRequest = ({ file }: TrustedAgent): CustomAgent =>
  asCustom(file);

export const asCustom = ({ source, definition }: LoadedAgent): CustomAgent => ({
  kind: "custom",
  source,
  definition,
});

/**
 * Why an agent can't start one of a file as its subagent, for the user. Null
 * if it can.
 */
export function whyNotSubagent(
  file: LoadedAgent,
  main: MainAgent,
): string | null {
  const agent = main.trusted?.file.definition ?? null;
  if (agent !== null && !agent.tools.includes("task")) {
    return `The agent "${agent.name}" has no \`task\` tool, so it can't start subagents.`;
  }
  const refusal = whyNotStartable(subagentTraits(asCustom(file)), {
    mode: main.mode,
    agent,
  });
  return refusal === null ? null : refusal.why;
}

/**
 * The subagents that a Turn can start. `mentioned` are never left out for the
 * others. The one that works on the Turn is only among them if the user asks
 * for it: else its model could hand all of the work to a second one. Always in
 * the same order, for the provider's prompt cache.
 */
export function subagentsFor(
  main: MainAgent,
  allowed: readonly TrustedAgent[],
  mentioned: readonly TrustedAgent[],
): TrustedAgent[] {
  const nameOf = ({ file }: TrustedAgent) => file.definition.name;
  const names = new Set([
    ...mentioned.map(nameOf),
    ...(main.trusted === null ? [] : [nameOf(main.trusted)]),
  ]);
  return [...mentioned, ...allowed.filter((each) => !names.has(nameOf(each)))]
    .filter(({ file }) => whyNotSubagent(file, main) === null)
    .slice(0, MAX_LISTED_SUBAGENTS)
    .sort((one, other) => (nameOf(one) < nameOf(other) ? -1 : 1));
}

/** What the main model is told of them. */
export const listedSubagents = ({ subagents }: TurnAgent): ListedSubagent[] =>
  subagents.map(({ file: { definition } }) => ({
    name: definition.name,
    description: definition.description,
  }));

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
