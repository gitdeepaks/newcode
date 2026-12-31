import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { useMemo } from "react";
import type { FileMentionOption } from "../components/file-mention-popover";
import { agentFiles } from "../lib/definition-files";
import { TRUST_MARKS } from "../lib/trusted-files";
import { workspaceRoot } from "../lib/workspace-root";
import { useLatestState } from "./use-latest-state";

type MentionMatch = {
  /** Which `@` of the prompt it is: that stays when text before it changes. */
  ordinal: number;
  start: number;
  query: string;
};

const ignoredDirectoryNames = new Set([
  ".git",
  ".turbo",
  "dist",
  "node_modules",
]);

const maxMentionOptions = 2_000;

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
  const files = useMemo(() => getWorkspaceFileOptions(), []);
  const allOptions = useMemo(
    () => [...subagentOptions(items), ...files],
    [items, files],
  );
  const menuOf = ({ prompt, closedFor }: MenuState) => {
    const match = getActiveMentionMatch(prompt);
    const options =
      match && match.ordinal !== closedFor
        ? filterOptions(allOptions, match.query)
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

function getWorkspaceFileOptions() {
  const options: FileMentionOption[] = [];

  collectWorkspaceFileOptions(workspaceRoot, options);

  return options.sort((first, second) => {
    if (first.type !== second.type) {
      return first.type === "directory" ? -1 : 1;
    }

    return first.path.localeCompare(second.path);
  });
}

function collectWorkspaceFileOptions(
  directory: string,
  options: FileMentionOption[],
) {
  if (options.length >= maxMentionOptions) {
    return;
  }

  const entries = readdirSync(directory, { withFileTypes: true });

  for (const entry of entries) {
    if (options.length >= maxMentionOptions) {
      return;
    }

    if (entry.isDirectory() && ignoredDirectoryNames.has(entry.name)) {
      continue;
    }

    const absolutePath = join(directory, entry.name);
    const relativePath = relative(workspaceRoot, absolutePath);

    if (entry.isDirectory()) {
      options.push({ path: `${relativePath}/`, type: "directory" });
      collectWorkspaceFileOptions(absolutePath, options);
      continue;
    }

    if (entry.isFile()) {
      options.push({ path: relativePath, type: "file" });
    }
  }
}

function filterOptions(options: readonly FileMentionOption[], query: string) {
  const normalizedQuery = query.toLowerCase();

  if (!normalizedQuery) {
    return options;
  }

  return options.filter((option) =>
    option.path.toLowerCase().includes(normalizedQuery),
  );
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
