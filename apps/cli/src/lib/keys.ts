import type { KeyEvent } from "@opentui/core";

type PromptKey = {
  /** As the terminal names it. */
  name: string;
  ctrl?: true;
  shift?: true;
  /** With Ctrl, Shift or Alt held as well it is another key. */
  alone?: true;
  /** As it is written on screen. */
  label: string;
  does: string;
};

const definePromptKeys = <const Keys extends Record<string, PromptKey>>(
  keys: Keys,
) => keys;

/**
 * The keys of the prompt and the screens behind it. Whoever handles one takes
 * it from here, and `/help` lists them, so the two can't differ. A dialog
 * names its own keys.
 */
export const promptKeys = definePromptKeys({
  send: { name: "return", label: "enter", does: "Send the message" },
  newLine: { name: "j", ctrl: true, label: "ctrl+j", does: "Start a new line" },
  newLineToo: {
    name: "return",
    shift: true,
    label: "shift+enter",
    does: "The same, in terminals that pass it on",
  },
  nextAgent: {
    name: "tab",
    alone: true,
    label: "tab",
    does: "Change who works with you",
  },
  takeSuggestion: {
    name: "right",
    label: "→",
    does: "Take the suggested message",
  },
  leave: {
    name: "escape",
    label: "esc",
    does: "Close a menu, stop the work or go back",
  },
  clear: {
    name: "c",
    ctrl: true,
    label: "ctrl+c",
    does: "Clear the prompt, or quit if it's empty",
  },
  expandDiffs: {
    name: "o",
    ctrl: true,
    label: "ctrl+o",
    does: "Show diffs in full, or shorten them",
  },
});

/** Esc pressed twice at once comes as Alt+Esc, so others held don't matter. */
export function isKey(
  key: Pick<KeyEvent, "name" | "ctrl" | "shift" | "meta" | "option">,
  { name, ctrl, shift, alone }: PromptKey,
): boolean {
  return (
    key.name === name &&
    (!ctrl || key.ctrl) &&
    (!shift || key.shift) &&
    !(alone && (key.ctrl || key.shift || key.meta || key.option))
  );
}

/** For a text field, which finds its keys itself. */
export function bindingOf({ name, ctrl, shift }: PromptKey) {
  return { name, ctrl: ctrl ?? false, shift: shift ?? false };
}
