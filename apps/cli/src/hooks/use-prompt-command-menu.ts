import { useState } from "react";
import { commandFiles } from "../lib/definition-files";
import {
  chooseItem,
  chooseTyped,
  getPromptMenuItems,
  type PromptCommandChoice,
} from "../lib/prompt-commands";

export function usePromptCommandMenu() {
  const [prompt, setPrompt] = useState("");
  const [selectedIndex, setActiveIndex] = useState(0);
  /** Esc closed it for the name that is being typed. */
  const [isClosed, setIsClosed] = useState(false);
  const files = commandFiles.use();
  const query = prompt.trim();
  const commands =
    isTypingName(query) && !isClosed ? getPromptMenuItems(query, files) : [];
  const isOpen = commands.length > 0;
  // The list can get shorter while it is open: files come and go.
  const activeIndex = Math.max(0, Math.min(selectedIndex, commands.length - 1));

  const handleKey = (key: { name: string }) => {
    if (!isOpen) {
      return false;
    }

    if (key.name === "escape") {
      setIsClosed(true);
      return true;
    }

    if (key.name === "up") {
      setActiveIndex(activeIndex === 0 ? commands.length - 1 : activeIndex - 1);
      return true;
    }

    if (key.name === "down") {
      setActiveIndex((activeIndex + 1) % commands.length);
      return true;
    }

    return false;
  };

  const updatePrompt = (value: string) => {
    // A file may have been added or mended since the last command.
    if (value.trimStart().startsWith("/") && !query.startsWith("/")) {
      void commandFiles.refresh();
    }
    setPrompt(value);
    setActiveIndex(0);
    if (!isTypingName(value.trim())) {
      setIsClosed(false);
    }
  };

  const clearPrompt = () => {
    setPrompt("");
    setIsClosed(false);
  };

  /** What Enter runs: the menu's line, or what was typed. Null: a message. */
  const choose = (value: string): PromptCommandChoice | null => {
    const active = commands[activeIndex];
    return active === undefined
      ? chooseTyped(value, files)
      : chooseItem(active);
  };

  /**
   * For text like "/name …" that `choose` takes for a message: whether that
   * still holds for the files as they are now. The name could be that of a
   * file which came a moment ago, and that nobody said yes to.
   */
  const chooseAgain = async (
    value: string,
  ): Promise<PromptCommandChoice | null> =>
    chooseTyped(value, await commandFiles.refresh());

  const chooseAtIndex = (index: number): PromptCommandChoice | null => {
    const command = commands[index];
    return command === undefined ? null : chooseItem(command);
  };

  return {
    activeIndex,
    choose,
    chooseAgain,
    chooseAtIndex,
    clearPrompt,
    commands,
    handleKey,
    isOpen,
    prompt,
    setActiveIndex,
    updatePrompt,
  };
}

/** Whether what was typed is a command's name so far, without arguments. */
function isTypingName(query: string): boolean {
  return query.startsWith("/") && !/\s/.test(query);
}
