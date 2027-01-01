import type { ScrollBoxRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { useRef } from "react";
import { promptKeys } from "../lib/keys";
import { isSessionCommand, promptCommands } from "../lib/prompt-commands";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog } from "./dialog";
import { SCROLL_KEYS } from "./diff-dialog";

/** Rows that aren't the list: the dialog's frame, its title and the footer. */
const FIXED_ROWS = 13;
const NAME_WIDTH = 14;

const SECTIONS = [
  {
    title: "Commands",
    rows: promptCommands
      .filter(({ name }) => !isSessionCommand(name))
      .map(({ name, description }) => ({ name, does: description })),
  },
  {
    title: "Commands in a session",
    rows: promptCommands
      .filter(({ name }) => isSessionCommand(name))
      .map(({ name, description }) => ({ name, does: description })),
  },
  {
    title: "Keys",
    rows: Object.values(promptKeys).map(({ label, does }) => ({
      name: label,
      does,
    })),
  },
];

/** A title and an empty row for each section, but none before the first. */
const LIST_ROWS = SECTIONS.reduce(
  (rows, section) => rows + section.rows.length + 2,
  -1,
);

/** `/help`. In a small window the list scrolls. */
export function HelpDialog() {
  const theme = useTheme();
  const { height } = useTerminalDimensions();
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);
  useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    onKey: (key) => {
      const step = SCROLL_KEYS[key.name];
      if (step === undefined) {
        return false;
      }
      scrollboxRef.current?.scrollBy(step);
      return true;
    },
  });
  const room = Math.max(3, height - FIXED_ROWS);

  return (
    <Dialog title="Help" maxWidth={76}>
      <box flexDirection="column" gap={1}>
        <scrollbox ref={scrollboxRef} height={Math.min(LIST_ROWS, room)}>
          {SECTIONS.map(({ title, rows }, index) => (
            <box
              key={title}
              flexDirection="column"
              marginTop={index === 0 ? 0 : 1}
            >
              <text>
                <strong>{title}</strong>
              </text>
              {rows.map(({ name, does }) => (
                <text key={name} wrapMode="none" truncate>
                  {name.padEnd(NAME_WIDTH)}
                  <span fg={theme.textMuted}>{does}</span>
                </text>
              ))}
            </box>
          ))}
        </scrollbox>
        <text fg={theme.textMuted} wrapMode="word">
          {`/ lists your own commands too, and @ adds a file.${LIST_ROWS > room ? " ↑↓ pgup pgdn scroll" : ""}`}
        </text>
      </box>
    </Dialog>
  );
}
