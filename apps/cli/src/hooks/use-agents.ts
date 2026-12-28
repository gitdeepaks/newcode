import {
  agentModel,
  baseModeOf,
  type CodingModelId,
  getCodingModel,
  type Mode,
  modeRegistry,
} from "newcode-ai";
import { allowFile, type LoadedAgent } from "newcode-ai/client";
import { createElement, useEffect, useRef, useState } from "react";
import { AgentsDialog } from "../components/agents-dialog";
import { useDialog } from "../components/dialog";
import { toast } from "../components/toast";
import { agentFiles } from "../lib/definition-files";
import { trustedDigests, trustFile } from "../lib/trusted-files";
import { definitionOf, type TurnAgent } from "../lib/turn-agent";
import { nobodyToAsk, whyMissing } from "../lib/watched-files";
import { useTrustQuestion } from "./use-trust-question";

/** A file is gone for a moment while git or an editor writes it again. */
const GONE_AFTER_MS = 1500;

/** What the user selected: a Mode, or an agent from a file by its name. */
export type AgentChoice = {
  /** With a name, the Mode that takes the agent's place if its file goes. */
  mode: Mode;
  name: string | null;
};

/** The selected agent, for the screen. Nothing of it may be sent. */
export type SelectedAgent = {
  /** What its work counts as. */
  mode: Mode;
  /** Null for a Mode. */
  name: string | null;
  /** The user hasn't said yes to its file as it is now. */
  mark: "new" | "changed" | null;
  modelId: CodingModelId;
  /** Why it isn't the model that its file names. */
  modelNote: string | null;
};

/**
 * The agent that the user's next message is for. Tab and `/agents` select one
 * without a question; `take` asks, when there is something to send.
 */
export function useAgents(initial: AgentChoice, usersModelId: CodingModelId) {
  const files = agentFiles.use();
  const ask = useTrustQuestion();
  const { openDialog, closeDialog } = useDialog();
  const [choice, setChoice] = useState(initial);
  // Also for what goes on after a question, before the next render.
  const choiceRef = useRef(choice);

  function select(next: AgentChoice) {
    choiceRef.current = next;
    setChoice(next);
  }

  const file = files.items.find(isNamed(choice.name));

  /** So that the user never works in another agent without seeing it. */
  function fallBack(name: string, why: string) {
    const { mode } = choiceRef.current;
    select({ mode, name: null });
    toast.warning(`The agent ${name} can't be used`, {
      description: `${why} ${labelOf(mode)} mode takes its place.`,
      duration: 9000,
    });
  }

  const isMissing = files.isRead && choice.name !== null && file === undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once it is missing.
  useEffect(() => {
    if (!isMissing) {
      return;
    }
    const timer = setTimeout(checkAgain, GONE_AFTER_MS);
    async function checkAgain() {
      const { name } = choiceRef.current;
      const { items, problems } = await agentFiles.refresh();
      if (
        name !== null &&
        name === choiceRef.current.name &&
        !items.some(isNamed(name))
      ) {
        fallBack(name, whyMissing(name, problems));
      }
    }
    return () => clearTimeout(timer);
  }, [isMissing]);

  /**
   * Who the next message is for, once the user has said yes to its file. Null
   * if they didn't or the file can't be used; then nothing may be sent. For a
   * Mode there is nothing to wait for.
   *
   * `named` is selected first, as a slash command can ask for an agent.
   * `earlier` is one that was taken already, and counts if it is still the
   * selected one.
   */
  function take({
    named = null,
    earlier = null,
  }: {
    named?: string | null;
    earlier?: TurnAgent | null;
  } = {}): TurnAgent | Promise<TurnAgent | null> {
    const mode = modeRegistry.find(({ name }) => name === named);
    if (mode !== undefined) {
      select({ mode: mode.name, name: null });
    }
    const current = choiceRef.current;
    const name = mode === undefined ? (named ?? current.name) : null;
    if (name === null) {
      return { mode: current.mode, trusted: null };
    }
    if (earlier !== null && definitionOf(earlier)?.name === name) {
      return earlier;
    }
    return takeFile(name);
  }

  async function takeFile(name: string): Promise<TurnAgent | null> {
    const { items, problems } = await agentFiles.refresh();
    const agent = items.find(isNamed(name));
    if (agent === undefined) {
      const why = whyMissing(name, problems);
      if (choiceRef.current.name === name) {
        fallBack(name, why);
      } else {
        toast.error(`There is no agent ${name} to work with`, {
          description: problems.some(({ file }) => file === `${name}.md`)
            ? why
            : "No agent file has that name.",
          duration: 9000,
        });
      }
      return null;
    }
    if (!isMain(agent)) {
      toast.error(`${name} is only a subagent`, {
        description: `${agent.path} says "use: subagent", so you can't work with it yourself.`,
        duration: 9000,
      });
      return null;
    }
    const allowed = await allowFile<LoadedAgent>(agent, {
      digests: trustedDigests(agent.path),
      ask,
    });
    if (!allowed.ok) {
      if (allowed.reason === "nobody_to_ask") {
        toast.error(`The agent ${name} can't be used`, {
          description: nobodyToAsk(agent.path),
          duration: 9000,
        });
      }
      return null;
    }
    if (allowed.answer !== null) {
      trustFile(agent, allowed.answer);
      void agentFiles.refresh();
    }
    const mode = baseModeOf(agent.definition.tools);
    select({ mode, name });
    return { mode, trusted: allowed.trusted };
  }

  /** On Tab: the Modes, then the agents that aren't only subagents. */
  function selectNext() {
    const all = choices(files.items);
    const { mode, name } = choiceRef.current;
    const at = all.findIndex((each) =>
      name === null
        ? each.name === null && each.mode === mode
        : each.name === name,
    );
    const next = all[at + 1] ?? all[0];
    if (next !== undefined) {
      select(next);
    }
  }

  function openList() {
    openDialog({
      title: "Agents",
      content: createElement(AgentsDialog, {
        active: choiceRef.current,
        onSelect: (next: AgentChoice) => {
          closeDialog();
          select(next);
        },
      }),
    });
  }

  return {
    selected: toSelected(choice, file, usersModelId),
    /** What another screen has to know to go on with it. */
    choice,
    selectNext,
    openList,
    take,
  };
}

/** For the screen that the route leads to. */
export const toRoute = ({ mode, name }: AgentChoice) => ({
  mode,
  ...(name === null ? {} : { agent: name }),
});

const isNamed =
  (name: string | null) =>
  ({ definition }: LoadedAgent) =>
    definition.name === name;

export const isMain = ({ definition }: LoadedAgent) =>
  definition.use !== "subagent";

export const choiceOf = ({ definition }: LoadedAgent): AgentChoice => ({
  mode: baseModeOf(definition.tools),
  name: definition.name,
});

const choices = (agents: readonly LoadedAgent[]): AgentChoice[] => [
  ...modeRegistry.map(({ name }) => ({ mode: name, name: null })),
  ...agents.filter(isMain).map(choiceOf),
];

const labelOf = (mode: Mode) =>
  modeRegistry.find(({ name }) => name === mode)?.label;

function toSelected(
  { mode, name }: AgentChoice,
  file: ReturnType<typeof agentFiles.use>["items"][number] | undefined,
  usersModelId: CodingModelId,
): SelectedAgent {
  if (file === undefined) {
    return {
      mode,
      name,
      mark: null,
      modelId: usersModelId,
      modelNote: null,
    };
  }
  const { definition, source, trust } = file;
  const { modelId, note } = agentModel(
    { kind: "custom", source, definition },
    usersModelId,
  );
  return {
    mode: baseModeOf(definition.tools),
    name,
    mark: trust === "new" || trust === "changed" ? trust : null,
    modelId,
    modelNote:
      note === null
        ? null
        : `${note}, so it is ${getCodingModel(modelId).label}`,
  };
}
