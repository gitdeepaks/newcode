import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { FILES_ONLY, fromTurn, REDO_HINT } from "../lib/undo-summary";
import { Dialog } from "./dialog";

/**
 * What can be done from one of the user's messages: undo its Turn and every
 * later one, or see what its Turn changed.
 */
export function RevertDialog({
  prompt,
  turns,
  includesOwn,
  files,
  ownFiles,
  onRevert,
  onShowDiff,
}: {
  /** How the message starts. */
  prompt: string;
  /** Turns from this message on that can be undone. */
  turns: number;
  /** Whether this message's own Turn is one of them. */
  includesOwn: boolean;
  /** Files those Turns changed. */
  files: number;
  /** Files this message's own Turn changed, undone or not; 0 if none. */
  ownFiles: number;
  onRevert: () => void;
  onShowDiff: () => void;
}) {
  const theme = useTheme();
  const canRevert = turns > 0;
  const canShowDiff = ownFiles > 0;
  useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    onKey: (key) => {
      if (canRevert && (key.name === "return" || key.name === "enter")) {
        onRevert();
        return true;
      }
      if (canShowDiff && key.name === "d") {
        onShowDiff();
        return true;
      }
      return false;
    },
  });

  const later = turns - (includesOwn ? 1 : 0);
  const scope = includesOwn
    ? `this turn${later > 0 ? ` and the ${later === 1 ? "one" : later} after it` : ""}`
    : `the ${turns === 1 ? "turn" : `${turns} turns`} after this message`;

  return (
    <Dialog title={`Revert to here${fromTurn(prompt)}`} maxWidth={72}>
      <box flexDirection="column" gap={1}>
        <text fg={theme.text} wrapMode="word">
          {canRevert
            ? `Undo puts back the files of ${scope}: ${files} ${files === 1 ? "file" : "files"}. The conversation stays.`
            : "Every turn from here on is undone already."}
        </text>
        {canRevert ? (
          <text fg={theme.textSecondary} wrapMode="word">
            {`${FILES_ONLY} ${REDO_HINT}`}
          </text>
        ) : null}
        {canRevert ? (
          <text onMouseDown={onRevert}>
            <strong>enter</strong>
            <span fg={theme.textSecondary}> undo from here</span>
          </text>
        ) : null}
        {canShowDiff ? (
          <text onMouseDown={onShowDiff}>
            <strong>d</strong>
            <span fg={theme.textSecondary}>
              {` show what this turn changed (${ownFiles} ${ownFiles === 1 ? "file" : "files"})`}
            </span>
          </text>
        ) : null}
        <text>
          <strong>esc</strong>
          <span fg={theme.textSecondary}> close</span>
        </text>
      </box>
    </Dialog>
  );
}
