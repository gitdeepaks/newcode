import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { FILES_ONLY, fromTurns, listed } from "../lib/undo-summary";
import { Dialog } from "./dialog";

/**
 * Asks whether to undo or redo although some of the files changed since. Those
 * are left alone.
 */
export function UndoDialog({
  action,
  prompt,
  turns,
  changed,
  undoable,
  onConfirm,
}: {
  action: "undo" | "redo";
  /** How the message of the oldest Turn starts. */
  prompt: string;
  turns: number;
  changed: readonly string[];
  /** How many files can be put back. */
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

  const since =
    action === "undo" ? "the agent was done with them" : "they were undone";
  const files = undoable === 1 ? "file" : `${undoable} files`;
  const skip =
    action === "undo"
      ? ` skip ${turns === 1 ? "this turn" : "these turns"}, so the next /undo goes further back`
      : " take back the undo without changing any file";

  return (
    <Dialog title="Some files changed since" maxWidth={72}>
      <box flexDirection="column" gap={1}>
        <text fg={theme.text} wrapMode="word">
          {`These files${fromTurns({ prompt, turns }, action)} changed after ${since}, so ${action} leaves them alone.`}
        </text>
        <text fg={theme.warn} wrapMode="word">
          {listed("Left alone", changed)}
        </text>
        {action === "undo" ? (
          <text fg={theme.textSecondary} wrapMode="word">
            {FILES_ONLY}
          </text>
        ) : null}
        <text onMouseDown={onConfirm}>
          <strong>enter</strong>
          <span fg={theme.textSecondary}>
            {undoable === 0 ? skip : ` ${action} the other ${files}`}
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
