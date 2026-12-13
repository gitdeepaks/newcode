import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { FILES_ONLY, fromTurn, listed } from "../lib/undo-summary";
import { Dialog } from "./dialog";

/** Asks whether to undo a Turn although some of its files changed since. */
export function UndoDialog({
  prompt,
  changed,
  undoable,
  onConfirm,
}: {
  /** How the Turn's message starts. */
  prompt: string;
  changed: readonly string[];
  /** How many files can be undone. */
  undoable: number;
  onConfirm: () => void;
}) {
  const theme = useTheme();
  useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    onKey: (key) => {
      if (key.name !== "return" && key.name !== "enter") {
        return false;
      }
      onConfirm();
      return true;
    },
  });

  return (
    <Dialog title="Some files changed since" maxWidth={72}>
      <box flexDirection="column" gap={1}>
        <text fg={theme.text} wrapMode="word">
          {`These files${fromTurn(prompt)} changed after the agent was done with them, so undo leaves them alone.`}
        </text>
        <text fg={theme.warn} wrapMode="word">
          {listed("Left alone", changed)}
        </text>
        <text fg={theme.textSecondary} wrapMode="word">
          {FILES_ONLY}
        </text>
        <text onMouseDown={onConfirm}>
          <strong>enter</strong>
          <span fg={theme.textSecondary}>
            {undoable === 0
              ? " skip this turn, so the next /undo goes further back"
              : ` undo the other ${undoable === 1 ? "file" : `${undoable} files`}`}
          </span>
        </text>
        <text>
          <strong>esc</strong>
          <span fg={theme.textSecondary}> change nothing</span>
        </text>
      </box>
    </Dialog>
  );
}
