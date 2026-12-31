import { formatCredits } from "newcode-ai";
import { useEffect, useRef } from "react";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog } from "./dialog";

/** Asks whether a session that reached its budget may go on. */
export function RaiseBudgetDialog({
  spentCredits,
  budgetCredits,
  raisedCredits,
  isFixRound,
  onConfirm,
  onClose,
}: {
  spentCredits: number;
  budgetCredits: number;
  /** What the budget becomes if the user agrees. */
  raisedCredits: number;
  /** Whether a failed check was to be sent back, and not a message. */
  isFixRound: boolean;
  onConfirm: () => void;
  /** Called however it closes, also after `onConfirm`. */
  onClose?: () => void;
}) {
  const theme = useTheme();
  const onCloseRef = useRef(onClose);
  useEffect(() => () => onCloseRef.current?.(), []);
  useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    comesUnasked: true,
    onKey: (key) => {
      if (key.name !== "return" && key.name !== "enter") {
        return false;
      }
      onConfirm();
      return true;
    },
  });

  return (
    <Dialog title="Session budget reached" maxWidth={64}>
      <box flexDirection="column" gap={1}>
        <text fg={theme.text} wrapMode="word">
          {`This session has spent ${formatCredits(spentCredits)} and its budget is ${budgetCredits}, so ${isFixRound ? "the failed check wasn't sent back to be fixed" : "your message wasn't sent"}.`}
        </text>
        <text onMouseDown={onConfirm}>
          <strong>enter</strong>
          <span fg={theme.textSecondary}>
            {` raise the budget to ${formatCredits(raisedCredits)} and ${isFixRound ? "fix it" : "send"}`}
          </span>
        </text>
        <text>
          <strong>esc</strong>
          <span fg={theme.textSecondary}> keep the budget</span>
        </text>
      </box>
    </Dialog>
  );
}
