import { commandFiles } from "../lib/definition-files";
import {
  chooseItem,
  chooseTyped,
  getPromptMenuItems,
  type PromptCommandChoice,
  type PromptMenuItem,
} from "../lib/prompt-commands";
import { useLatestState } from "./use-latest-state";

type MenuState = {
  prompt: string;
  selectedIndex: number;
  /** Esc closed it for the name that is being typed. */
  isClosed: boolean;
};

const EMPTY: MenuState = { prompt: "", selectedIndex: 0, isClosed: false };

export function usePromptCommandMenu() {
  const [state, setState, latestRef] = useLatestState(EMPTY);
  const files = commandFiles.use();

  const menuOf = ({ prompt, selectedIndex, isClosed }: MenuState) => {
    const query = prompt.trim();
    const commands: PromptMenuItem[] =
      isTypingName(query) && !isClosed ? getPromptMenuItems(query, files) : [];
    return {
      commands,
      isOpen: commands.length > 0,
      // The list can get shorter while it is open: files come and go.
      activeIndex: Math.max(0, Math.min(selectedIndex, commands.length - 1)),
    };
  };
  const { commands, isOpen, activeIndex } = menuOf(state);

  const setActiveIndex = (selectedIndex: number) =>
    setState({ ...latestRef.current, selectedIndex });

  const handleKey = (key: { name: string }) => {
    const { commands, isOpen, activeIndex } = menuOf(latestRef.current);
    if (!isOpen) {
      return false;
    }

    if (key.name === "escape") {
      setState({ ...latestRef.current, isClosed: true });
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
    const { prompt, isClosed } = latestRef.current;
    if (value === prompt) {
      return;
    }
    // A file may have been added or mended since the last command.
    if (value.trimStart().startsWith("/") && !prompt.trim().startsWith("/")) {
      void commandFiles.refresh();
    }
    setState({
      prompt: value,
      selectedIndex: 0,
      isClosed: isClosed && isTypingName(value.trim()),
    });
  };

  const clearPrompt = () => setState(EMPTY);

  /** What Enter runs: the menu's line, or what was typed. Null: a message. */
  const choose = (value: string): PromptCommandChoice | null => {
    const { commands, activeIndex } = menuOf(latestRef.current);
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
    setActiveIndex,
    updatePrompt,
  };
}

/** Whether what was typed is a command's name so far, without arguments. */
function isTypingName(query: string): boolean {
  return query.startsWith("/") && !/\s/.test(query);
}
