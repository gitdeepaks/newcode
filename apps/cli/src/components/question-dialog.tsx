import type { QuestionInput, QuestionOutput } from "newcode-ai";
import { useEffect, useRef, useState } from "react";
import { useLatestState } from "../hooks/use-latest-state";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog, getDialogColors, useDialog } from "./dialog";

const MAX_WIDTH = 84;

/**
 * The agent's question, with its options and a last one to write an answer.
 * No option is selected at first, so an Enter meant for something else
 * doesn't answer it; a digit picks its option. Closing it is no answer.
 */
export function QuestionDialog({
  question,
  onAnswer,
}: {
  question: QuestionInput;
  /** Called once; null if the user closed it. */
  onAnswer: (answer: QuestionOutput | null) => void;
}) {
  const theme = useTheme();
  const { background } = getDialogColors(theme);
  const { closeDialog } = useDialog();
  /** The option chosen, or `options.length` for one's own answer. */
  const [selected, setSelected, selectedRef] = useLatestState<number | null>(
    null,
  );
  const [isWriting, setIsWriting] = useState(false);
  const onAnswerRef = useRef<typeof onAnswer | null>(onAnswer);
  const { options } = question;
  const choices = [
    ...options,
    { label: "Something else", description: "write your own answer" },
  ];

  function answer(given: QuestionOutput) {
    onAnswerRef.current?.(given);
    onAnswerRef.current = null;
    closeDialog();
  }

  function choose(index: number) {
    const option = options[index];
    if (option === undefined) {
      setIsWriting(true);
    } else {
      answer({ answer: option.label, custom: false });
    }
  }

  useEffect(
    () => () => {
      onAnswerRef.current?.(null);
      onAnswerRef.current = null;
    },
    [],
  );

  const { isFocused } = useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    comesUnasked: true,
    onKey: (key) => {
      if (isWriting) {
        return false;
      }
      const picked = selectedRef.current;
      const digit = Number(key.name);
      if (Number.isInteger(digit) && digit >= 1 && digit <= choices.length) {
        choose(digit - 1);
        return true;
      }
      switch (key.name) {
        case "up":
          setSelected(Math.max(0, (picked ?? choices.length) - 1));
          return true;
        case "down":
          setSelected(
            Math.min(choices.length - 1, picked === null ? 0 : picked + 1),
          );
          return true;
        case "return":
        case "enter":
          if (picked !== null) {
            choose(picked);
          }
          return true;
        default:
          return false;
      }
    },
  });

  return (
    <Dialog title="The agent asks" maxWidth={MAX_WIDTH}>
      <box flexDirection="column" gap={1}>
        <text wrapMode="word">
          <strong>{question.question}</strong>
        </text>
        {isWriting ? (
          <input
            placeholder="Your answer"
            focused={isFocused}
            // OpenTUI also types this event for a form's submit.
            onSubmit={(value: unknown) => {
              if (typeof value === "string" && value.trim() !== "") {
                answer({ answer: value.trim(), custom: true });
              }
            }}
            backgroundColor={background}
            focusedBackgroundColor={background}
            textColor={theme.text}
            focusedTextColor={theme.text}
            placeholderColor={theme.textMuted}
            cursorColor={theme.cursor}
          />
        ) : (
          <box flexDirection="column" flexShrink={0}>
            {choices.map((choice, index) => (
              <text
                // biome-ignore lint/suspicious/noArrayIndexKey: labels can repeat; the options never change
                key={index}
                wrapMode="word"
                onMouseDown={() => choose(index)}
              >
                <span fg={selected === index ? theme.success : theme.textMuted}>
                  {selected === index ? "❯ " : "  "}
                </span>
                <span fg={theme.textMuted}>{`${index + 1}. `}</span>
                <strong>{choice.label}</strong>
                {choice.description === undefined ? null : (
                  <span fg={theme.textSecondary}>
                    {`  ${choice.description}`}
                  </span>
                )}
              </text>
            ))}
          </box>
        )}
        <text fg={theme.textMuted} wrapMode="word">
          {isWriting
            ? "enter send · esc don't answer"
            : "↑↓ choose · enter or a number answers · esc don't answer"}
        </text>
      </box>
    </Dialog>
  );
}
