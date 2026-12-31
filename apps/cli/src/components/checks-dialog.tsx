import type { FoundCheck } from "newcode-ai/client";
import { useEffect, useRef } from "react";
import { useLatestState } from "../hooks/use-latest-state";
import { oneLine } from "../lib/one-line";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog, useDialog } from "./dialog";

const ANSWERS = [
  {
    answer: "allow",
    label: "Always",
    meaning: "run them after every turn that changes files",
  },
  {
    answer: "deny",
    label: "Never",
    meaning: "don't run checks in this project",
  },
] as const;

export type ChecksAnswer = (typeof ANSWERS)[number]["answer"] | "not-now";

/**
 * Asks whether a project's own checks may run. A cloned project's scripts are
 * code the user hasn't vetted, so each is shown, and no answer is selected:
 * an Enter meant for the prompt must not allow them.
 */
export function ChecksDialog({
  checks,
  onAnswer,
}: {
  checks: readonly FoundCheck[];
  /** Called once, also when the dialog is closed without an answer. */
  onAnswer: (answer: ChecksAnswer) => void;
}) {
  const theme = useTheme();
  const { closeDialog } = useDialog();
  const [selected, setSelected, selectedRef] = useLatestState<number | null>(
    null,
  );
  const onAnswerRef = useRef<typeof onAnswer | null>(onAnswer);

  function answer(choice: ChecksAnswer) {
    onAnswerRef.current?.(choice);
    onAnswerRef.current = null;
    closeDialog();
  }

  useEffect(
    () => () => {
      onAnswerRef.current?.("not-now");
      onAnswerRef.current = null;
    },
    [],
  );

  useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    comesUnasked: true,
    onKey: (key) => {
      switch (key.name) {
        case "up":
          setSelected(0);
          return true;
        case "down":
          setSelected(selectedRef.current === null ? 0 : 1);
          return true;
        case "return":
        case "enter": {
          const picked = selectedRef.current;
          const choice = picked === null ? undefined : ANSWERS[picked];
          if (choice !== undefined) {
            answer(choice.answer);
          }
          return true;
        }
        default:
          return false;
      }
    },
  });

  return (
    <Dialog title="Run these checks after edits?" maxWidth={84}>
      <box flexDirection="column" gap={1}>
        <box flexDirection="column">
          {checks.map((check) => (
            <text key={`${check.folder} ${check.command}`} wrapMode="word">
              <strong>{check.command}</strong>
              <span fg={theme.textMuted}>
                {check.folder === "" ? "" : ` in ${check.folder}`}
              </span>
              <span fg={theme.textSecondary}>
                {check.script === null ? "" : `  →  ${oneLine(check.script)}`}
              </span>
            </text>
          ))}
        </box>
        <text fg={theme.warn} wrapMode="word">
          This is the project's own code. Allow it only if you trust the
          project. You are asked again if one of these commands changes.
        </text>
        <box flexDirection="column">
          {ANSWERS.map(({ answer: choice, label, meaning }, index) => (
            <text key={choice} onMouseDown={() => answer(choice)}>
              <span fg={selected === index ? theme.success : theme.textMuted}>
                {selected === index ? "❯ " : "  "}
              </span>
              <strong>{label}</strong>
              <span fg={theme.textSecondary}>{`  ${meaning}`}</span>
            </text>
          ))}
        </box>
        <text fg={theme.textMuted} wrapMode="word">
          ↑↓ choose · enter confirm · esc not now. Your answer is saved in your
          own config, not in the project.
        </text>
      </box>
    </Dialog>
  );
}
