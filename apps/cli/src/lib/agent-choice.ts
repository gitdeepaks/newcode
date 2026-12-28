import { baseModeOf, type Mode } from "newcode-ai";
import type { LoadedAgent } from "newcode-ai/client";

/** What the user selected: a Mode, or an agent from a file by its name. */
export type AgentChoice = {
  /** With a name, the Mode that takes the agent's place if its file goes. */
  mode: Mode;
  name: string | null;
};

/** Whether the user can work with it, and not only the agent. */
export const isMain = ({ definition }: LoadedAgent) =>
  definition.use !== "subagent";

export const choiceOf = ({ definition }: LoadedAgent): AgentChoice => ({
  mode: baseModeOf(definition.tools),
  name: definition.name,
});

/** For the screen that the route leads to. */
export const toRoute = ({ mode, name }: AgentChoice) => ({
  mode,
  ...(name === null ? {} : { agent: name }),
});
