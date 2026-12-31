import { useEffect, useMemo } from "react";
import type { FileMentionOption } from "../components/file-mention-popover";
import { agentFiles } from "../lib/definition-files";
import { TRUST_MARKS } from "../lib/trusted-files";
import {
  findFiles,
  type WorkspaceFile,
  workspaceFiles,
} from "../lib/workspace-files";
import { useLatestState } from "./use-latest-state";

type MentionMatch = {
  /** Which `@` of the prompt it is: that stays when text before it changes. */
  ordinal: number;
  start: number;
  query: string;
};

const MAX_FILE_OPTIONS = 100;

type MenuState = {
  prompt: string;
  activeIndex: number;
  /** The mention, by its ordinal, that Esc closed the menu for. */
  closedFor: number | null;
};

const EMPTY: MenuState = { prompt: "", activeIndex: 0, closedFor: null };

export function useFileMentionMenu() {
  const [state, setState, latestRef] = useLatestState(EMPTY);
  const { items } = agentFiles.use();
  const agents = useMemo(() => subagentOptions(items), [items]);
  const files = workspaceFiles.use();
  useEffect(() => workspaceFiles.refresh(), []);
  const menuOf = ({ prompt, closedFor }: MenuState) => {
    const match = getActiveMentionMatch(prompt);
    const options =
      match && match.ordinal !== closedFor
        ? optionsFor(agents, files, match.query)
        : [];
    return { match, options, isOpen: options.length > 0 };
  };
  const { options, isOpen } = menuOf(state);

  const setActiveIndex = (activeIndex: number) =>
    setState({ ...latestRef.current, activeIndex });

  const handleKey = (key: { name: string }) => {
    const { activeIndex } = latestRef.current;
    const { match, options, isOpen } = menuOf(latestRef.current);
    if (!isOpen) {
      return false;
    }

    if (key.name === "escape") {
      setState({ ...latestRef.current, closedFor: match?.ordinal ?? null });
      return true;
    }

    if (key.name === "up") {
      setActiveIndex(activeIndex === 0 ? options.length - 1 : activeIndex - 1);
      return true;
    }

    if (key.name === "down") {
      setActiveIndex((activeIndex + 1) % options.length);
      return true;
    }

    return false;
  };

  const updatePrompt = (prompt: string) => {
    const latest = latestRef.current;
    if (prompt === latest.prompt) {
      return;
    }
    const ordinal = getActiveMentionMatch(prompt)?.ordinal;
    if (
      ordinal !== undefined &&
      ordinal !== getActiveMentionMatch(latest.prompt)?.ordinal
    ) {
      // The agent, or the user elsewhere, may have made some since.
      workspaceFiles.refresh();
    }
    setState({
      prompt,
      activeIndex: 0,
      closedFor: latest.closedFor === ordinal ? latest.closedFor : null,
    });
  };

  const clearPrompt = () => setState(EMPTY);

  /** The prompt with this option in it. Undefined if none is there to pick. */
  const insertOptionAtIndex = (index: number) => {
    const { prompt } = latestRef.current;
    const { match, options } = menuOf(latestRef.current);
    const option = options[index];

    if (!match || !option) {
      return undefined;
    }

    const nextPrompt = `${prompt.slice(0, match.start)}@${option.path} ${prompt.slice(match.start + match.query.length + 1)}`;
    const cursorOffset = match.start + option.path.length + 2;

    return { cursorOffset, prompt: nextPrompt };
  };

  /** The same for the active option, as Enter picks it. */
  const insertActiveOption = () =>
    insertOptionAtIndex(latestRef.current.activeIndex);

  return {
    activeIndex: state.activeIndex,
    clearPrompt,
    handleKey,
    insertActiveOption,
    insertOptionAtIndex,
    isOpen,
    options,
    setActiveIndex,
    updatePrompt,
  };
}

/** Whom the user can have started, before the files. */
function subagentOptions(
  files: ReturnType<typeof agentFiles.use>["items"],
): FileMentionOption[] {
  return files
    .filter(({ definition }) => definition.use !== "main")
    .map(({ definition, trust }) => ({
      path: definition.name,
      type: "agent" as const,
      description: `${TRUST_MARKS[trust]}${definition.description}`,
    }));
}

/** Agents first, and no more than anyone would go through. */
function optionsFor(
  agents: readonly FileMentionOption[],
  files: readonly WorkspaceFile[],
  query: string,
): FileMentionOption[] {
  const wanted = query.toLowerCase();
  return [
    ...agents.filter(({ path }) => path.toLowerCase().includes(wanted)),
    ...findFiles(files, query, MAX_FILE_OPTIONS),
  ];
}

function getActiveMentionMatch(prompt: string): MentionMatch | undefined {
  const mentionStart = prompt.lastIndexOf("@");

  if (mentionStart === -1 || !canStartMention(prompt, mentionStart)) {
    return undefined;
  }

  const query = prompt.slice(mentionStart + 1);

  if (/\s|["'`]/.test(query)) {
    return undefined;
  }

  return { ordinal: prompt.split("@").length - 1, start: mentionStart, query };
}

function canStartMention(prompt: string, index: number) {
  const previousCharacter = prompt[index - 1];

  if (previousCharacter && /[\w.-]/.test(previousCharacter)) {
    return false;
  }

  return !isInsideQuotes(prompt.slice(0, index));
}

function isInsideQuotes(value: string) {
  let singleQuoted = false;
  let doubleQuoted = false;
  let backtickQuoted = false;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    const escaped = value[index - 1] === "\\";

    if (escaped) {
      continue;
    }

    if (character === "'" && !doubleQuoted && !backtickQuoted) {
      singleQuoted = !singleQuoted;
    }

    if (character === '"' && !singleQuoted && !backtickQuoted) {
      doubleQuoted = !doubleQuoted;
    }

    if (character === "`" && !singleQuoted && !doubleQuoted) {
      backtickQuoted = !backtickQuoted;
    }
  }

  return singleQuoted || doubleQuoted || backtickQuoted;
}
