import {
  agentModel,
  baseModeOf,
  type CodingModelId,
  getCodingModel,
  getModeConfig,
  type Mode,
  modeRegistry,
} from "newcode-ai";
import {
  allowFile,
  type LoadedAgent,
  type TrustedAgent,
  trustedOnly,
} from "newcode-ai/client";
import { createElement, useEffect, useRef, useState } from "react";
import { AgentsDialog } from "../components/agents-dialog";
import { useDialog } from "../components/dialog";
import { toast } from "../components/toast";
import { type AgentChoice, choiceOf, isMain } from "../lib/agent-choice";
import { agentFiles } from "../lib/definition-files";
import { mentionedNames } from "../lib/mentions";
import { trustedDigests, trustFile } from "../lib/trusted-files";
import {
  definitionOf,
  type MainAgent,
  subagentsFor,
  type TurnAgent,
  whyNotSubagent,
} from "../lib/turn-agent";
import {
  type Files,
  isMissingFile,
  nobodyToAsk,
  whyMissing,
} from "../lib/watched-files";
import { useTrustQuestion } from "./use-trust-question";

/** A file is gone for a moment while git or an editor writes it again. */
const GONE_AFTER_MS = 1500;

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
      description: `${why} ${getModeConfig(mode).label} mode takes its place.`,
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
      const files = await agentFiles.refresh();
      if (
        name !== null &&
        name === choiceRef.current.name &&
        !files.items.some(isNamed(name))
      ) {
        fallBack(name, whyMissing(name, files));
      }
    }
    return () => clearTimeout(timer);
  }, [isMissing]);

  /**
   * Who the next message is for, once the user has said yes to its file, and
   * to that of each subagent that `text` names with an @. Null if they didn't
   * or a file can't be used; then nothing may be sent. For a Mode and a text
   * without an @ there is nothing to wait for.
   *
   * `named` is selected first, as a slash command can ask for an agent.
   * `earlier` is one that was taken already for this text, and counts if it is
   * still the selected one.
   */
  function take({
    text = "",
    named = null,
    earlier = null,
  }: {
    text?: string;
    named?: string | null;
    earlier?: TurnAgent | null;
  } = {}): TurnAgent | Promise<TurnAgent | null> {
    const mode = modeRegistry.find(({ name }) => name === named);
    if (mode !== undefined) {
      select({ mode: mode.name, name: null });
    }
    const current = choiceRef.current;
    const name = mode === undefined ? (named ?? current.name) : null;
    if (
      earlier !== null &&
      (definitionOf(earlier)?.name ?? null) === name &&
      (name !== null || earlier.mode === current.mode)
    ) {
      return earlier;
    }
    const mentions = mentionedNames(text);
    const files = agentFiles.current();
    return name === null && mentions.length === 0 && files.isRead
      ? withSubagents({ mode: current.mode, trusted: null }, files.items, [])
      : takeFiles({ mode: current.mode, name }, mentions);
  }

  /**
   * All from one read: what the user is asked about is what is used. `mode` and
   * `name` are as they were at the Enter: the user can press Tab meanwhile.
   */
  async function takeFiles(
    { mode, name }: AgentChoice,
    mentions: readonly string[],
  ): Promise<TurnAgent | null> {
    const files = await agentFiles.refresh();
    const main =
      name === null ? { mode, trusted: null } : await takeMain(name, files);
    if (main === null) {
      return null;
    }
    const mentioned: TrustedAgent[] = [];
    for (const mention of mentions) {
      const agent = files.items.find(isNamed(mention));
      if (agent === undefined && !isMissingFile(mention, files)) {
        // Just a word with an @, or one of newcode's own.
        continue;
      }
      const trusted =
        agent === undefined
          ? refuse(mention, whyMissing(mention, files))
          : await takeSubagent(agent, main);
      if (trusted === null) {
        return null;
      }
      mentioned.push(trusted);
    }
    return withSubagents(main, files.items, mentioned);
  }

  async function takeSubagent(agent: LoadedAgent, main: MainAgent) {
    const why = whyNotSubagent(agent, main);
    return why === null ? allow(agent) : refuse(agent.definition.name, why);
  }

  function refuse(name: string, why: string): null {
    toast.error(`@${name} can't be started`, {
      description: why,
      duration: 9000,
    });
    return null;
  }

  async function takeMain(name: string, files: Files<LoadedAgent>) {
    const agent = files.items.find(isNamed(name));
    if (agent === undefined) {
      const why = whyMissing(name, files);
      if (choiceRef.current.name === name) {
        fallBack(name, why);
      } else {
        toast.error(`There is no agent ${name} to work with`, {
          description: why,
          duration: 9000,
        });
      }
      return null;
    }
    if (!isMain(agent)) {
      toast.error(`${name} is only a subagent`, {
        description: `${agent.path} says "use: subagent", so you can't work with it yourself. Write @${name} in a message to have it started.`,
        duration: 9000,
      });
      return null;
    }
    const trusted = await allow(agent);
    if (trusted === null) {
      return null;
    }
    const mode = baseModeOf(agent.definition.tools);
    select({ mode, name });
    return { mode, trusted };
  }

  /** Asks about a file where it has to. Null: it can't be used. */
  async function allow(agent: LoadedAgent): Promise<TrustedAgent | null> {
    const allowed = await allowFile<LoadedAgent>(agent, {
      digests: trustedDigests(agent.path),
      ask,
    });
    if (!allowed.ok) {
      if (allowed.reason === "nobody_to_ask") {
        toast.error(`The agent ${agent.definition.name} can't be used`, {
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
    return allowed.trusted;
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
        modelId: usersModelId,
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

/** With the files that the user has said yes to already, unasked. */
const withSubagents = (
  main: MainAgent,
  files: readonly LoadedAgent[],
  mentioned: readonly TrustedAgent[],
): TurnAgent => ({
  ...main,
  subagents: subagentsFor(main, trustedOnly(files, trustedDigests), mentioned),
});

const isNamed =
  (name: string | null) =>
  ({ definition }: LoadedAgent) =>
    definition.name === name;

const choices = (agents: readonly LoadedAgent[]): AgentChoice[] => [
  ...modeRegistry.map(({ name }) => ({ mode: name, name: null })),
  ...agents.filter(isMain).map(choiceOf),
];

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
