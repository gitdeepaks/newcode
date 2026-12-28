import { useTerminalDimensions } from "@opentui/react";
import type { LoadedCommand, TrustAnswer } from "newcode-ai/client";
import { useEffect, useRef, useState } from "react";
import { usePages } from "../hooks/use-pages";
import { countHidden, spellOut } from "../lib/one-line";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { wrapText } from "../lib/wrap-text";
import { Dialog, useDialog } from "./dialog";

const CHOICES = [
  {
    answer: "always",
    label: "Always, as it is now",
    meaning: "ask again when it changes",
  },
  {
    answer: "session",
    label: "This session",
    meaning: "as it is now, until newcode closes",
  },
  { answer: "no", label: "No", meaning: "send nothing" },
] as const;

const MAX_WIDTH = 84;
/** Rows around the file: the dialog's own, its texts, the answers, hints. */
const OTHER_ROWS = 23;

type Line = { text: string; from: "file" | "newcode" };

/**
 * All of a file, then the commands in it, as lines that fit, with nothing in
 * them hidden.
 */
function linesOf({ text, template }: LoadedCommand, width: number): Line[] {
  const fitting = (line: string) => {
    const parts = wrapText(spellOut(line.replaceAll("\t", "  ")), width);
    return parts.length === 0 ? [""] : parts;
  };
  const commands = template.flatMap((part) =>
    part.kind === "command" ? [part.command] : [],
  );
  const lines = text.replaceAll("\r\n", "\n").replace(/\n$/, "").split("\n");
  return [
    ...lines
      .flatMap(fitting)
      .map((line) => ({ text: line, from: "file" as const })),
    ...(commands.length === 0
      ? []
      : [
          "",
          "It runs, each time and before it is sent:",
          ...commands.map((command) => `$ ${command}`),
        ]
          .flatMap(fitting)
          .map((line) => ({ text: line, from: "newcode" as const }))),
  ];
}

/**
 * Asks whether a project's file may be used. It can come from a stranger, so
 * all of it is shown, no answer is selected, and there is no yes before the
 * last page was seen. Closing the dialog means no.
 */
export function TrustDialog({
  command,
  trust,
  onAnswer,
}: {
  command: LoadedCommand;
  trust: "new" | "changed";
  /** Called once. */
  onAnswer: (answer: TrustAnswer) => void;
}) {
  const theme = useTheme();
  const { closeDialog } = useDialog();
  const [selected, setSelected] = useState<TrustAnswer | null>(null);
  const onAnswerRef = useRef<typeof onAnswer | null>(onAnswer);

  const { width, height } = useTerminalDimensions();
  const lines = linesOf(
    command,
    Math.max(20, Math.min(MAX_WIDTH, Math.floor(width * 0.8)) - 10),
  );
  const { shown, isAllSeen, label, back, forward } = usePages(
    lines,
    Math.max(3, height - OTHER_ROWS),
  );
  const choices = CHOICES.filter(({ answer }) => answer === "no" || isAllSeen);
  const selectedIndex = choices.findIndex(({ answer }) => answer === selected);
  const hidden = countHidden(command.text.replaceAll("\r\n", "\n"));

  function answer(given: TrustAnswer) {
    onAnswerRef.current?.(given);
    onAnswerRef.current = null;
    closeDialog();
  }

  useEffect(
    () => () => {
      onAnswerRef.current?.("no");
      onAnswerRef.current = null;
    },
    [],
  );

  useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    onKey: (key) => {
      switch (key.name) {
        case "up": {
          const next = selectedIndex === -1 ? choices.length : selectedIndex;
          setSelected(choices[Math.max(0, next - 1)]?.answer ?? null);
          return true;
        }
        case "down": {
          const next = Math.min(choices.length - 1, selectedIndex + 1);
          setSelected(choices[next]?.answer ?? null);
          return true;
        }
        case "left":
        case "pageup":
          back();
          return true;
        case "right":
        case "pagedown":
          forward();
          return true;
        case "return":
        case "enter": {
          const choice = choices[selectedIndex];
          if (choice !== undefined) {
            answer(choice.answer);
          }
          return true;
        }
        case "tab":
          // The screen behind would change the mode that the user reads this in.
          return true;
        default:
          return false;
      }
    },
  });

  return (
    <Dialog title={`Use this project's /${command.name}?`} maxWidth={MAX_WIDTH}>
      <box flexDirection="column" gap={1}>
        <text height={1} flexShrink={0} wrapMode="none">
          <strong>{command.path}</strong>
          <span fg={theme.warn}>
            {trust === "changed" ? "  changed since you said yes" : ""}
          </span>
        </text>
        <box flexDirection="column" flexShrink={0}>
          {shown.map((line, index) => (
            <text
              // biome-ignore lint/suspicious/noArrayIndexKey: lines can repeat
              key={index}
              height={1}
              flexShrink={0}
              wrapMode="none"
            >
              {/* So that no line of the file looks like one of newcode's. */}
              <span fg={theme.textMuted}>
                {line.from === "file" ? "│ " : "  "}
              </span>
              {line.text}
            </text>
          ))}
          {label === null ? null : (
            <text height={1} flexShrink={0} wrapMode="none" fg={theme.warn}>
              {label}
            </text>
          )}
        </box>
        {hidden === 0 ? null : (
          <text fg={theme.danger} wrapMode="word" flexShrink={0}>
            {`It has ${hidden} hidden ${hidden === 1 ? "character" : "characters"}, shown as \\u{…}. The model would get ${hidden === 1 ? "it" : "them"} too.`}
          </text>
        )}
        <text fg={theme.warn} wrapMode="word" flexShrink={0}>
          This file came with the project. Its text would be sent as your
          message, with what is then in each @file it names.
        </text>
        <box flexDirection="column" flexShrink={0}>
          {choices.map((choice) => (
            <text key={choice.answer} onMouseDown={() => answer(choice.answer)}>
              <span
                fg={
                  selected === choice.answer ? theme.success : theme.textMuted
                }
              >
                {selected === choice.answer ? "❯ " : "  "}
              </span>
              <strong>{choice.label}</strong>
              <span fg={theme.textSecondary}>{`  ${choice.meaning}`}</span>
            </text>
          ))}
        </box>
        <text fg={theme.textMuted} wrapMode="word" flexShrink={0}>
          ↑↓ choose · enter confirm · esc no · /permissions takes it back
        </text>
      </box>
    </Dialog>
  );
}
