import { useTerminalDimensions } from "@opentui/react";
import { getCodingModel } from "newcode-ai";
import {
  canChangeFiles,
  type LoadedAgent,
  type LoadedCommand,
  type TrustAnswer,
} from "newcode-ai/client";
import { useEffect, useRef } from "react";
import { useLatestState } from "../hooks/use-latest-state";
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
 * All of a file, then what newcode does with it, as lines that fit, with
 * nothing in them hidden.
 */
function linesOf(file: LoadedCommand | LoadedAgent, width: number): Line[] {
  const fitting = (line: string) => {
    const parts = wrapText(spellOut(line.replaceAll("\t", "  ")), width);
    return parts.length === 0 ? [""] : parts;
  };
  const understood =
    "definition" in file ? describeAgent(file) : describeCommand(file);
  const lines = file.text
    .replaceAll("\r\n", "\n")
    .replace(/\n$/, "")
    .split("\n");
  return [
    ...lines
      .flatMap(fitting)
      .map((line) => ({ text: line, from: "file" as const })),
    ...(understood.length === 0 ? [] : ["", ...understood])
      .flatMap(fitting)
      .map((line) => ({ text: line, from: "newcode" as const })),
  ];
}

function describeCommand({ template, agent }: LoadedCommand): string[] {
  const commands = template.flatMap((part) =>
    part.kind === "command" ? [part.command] : [],
  );
  return [
    ...(agent === null ? [] : [`It selects the agent ${agent} first.`]),
    ...(commands.length === 0
      ? []
      : [
          "It runs, each time and before it is sent:",
          ...commands.map((command) => `$ ${command}`),
        ]),
  ];
}

/** Whose model it uses, or is compared with, by what it is for. */
const WHOSE_MODEL = {
  main: "yours",
  subagent: "that of the agent that starts it",
  all: "yours, or that of the agent that starts it",
} as const;

/** As newcode reads it: of two fields with one name, only the last counts. */
function describeAgent({ definition, notes }: LoadedAgent): string[] {
  const { tools, model, limits, use } = definition;
  const canRun = tools.includes("bash");
  const canChange = tools.some(
    (tool) => tool !== "bash" && canChangeFiles(tool),
  );
  return [
    "As newcode understands it:",
    `Tools: ${tools.join(", ")}`,
    `Model: ${model === null ? WHOSE_MODEL[use] : `${getCodingModel(model).label}, if ${WHOSE_MODEL[use]} is of the same provider and costs no less`}`,
    ...notes,
    ...(use === "all" ? [] : [`Use: only as a ${use} agent`]),
    ...(canChange
      ? [`Changes files: ${describeLimit(limits.edit, "any")}`]
      : []),
    ...(canRun ? [`Runs commands: ${describeLimit(limits.bash, "any")}`] : []),
    ...(canRun && limits.edit !== undefined
      ? ["A command that it runs can still change other files."]
      : []),
  ];
}

function describeLimit(matches: readonly string[] | undefined, all: string) {
  if (matches === undefined) {
    return all;
  }
  return matches.length === 0 ? "none" : `only ${matches.join(", ")}`;
}

/**
 * Asks whether a project's file may be used. It can come from a stranger, so
 * all of it is shown, no answer is selected, and there is no yes before the
 * last page was seen. Closing the dialog means no.
 */
export function TrustDialog({
  file,
  trust,
  onAnswer,
}: {
  file: LoadedCommand | LoadedAgent;
  trust: "new" | "changed";
  /** Called once. */
  onAnswer: (answer: TrustAnswer) => void;
}) {
  const theme = useTheme();
  const { closeDialog } = useDialog();
  const [selected, setSelected, selectedRef] =
    useLatestState<TrustAnswer | null>(null);
  const onAnswerRef = useRef<typeof onAnswer | null>(onAnswer);

  const { width, height } = useTerminalDimensions();
  const lines = linesOf(
    file,
    Math.max(20, Math.min(MAX_WIDTH, Math.floor(width * 0.8)) - 10),
  );
  const { shown, isAllSeen, label, back, forward } = usePages(
    lines,
    Math.max(3, height - OTHER_ROWS),
  );
  const choices = CHOICES.filter(({ answer }) => answer === "no" || isAllSeen);
  const hidden = countHidden(file.text.replaceAll("\r\n", "\n"));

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
      const selectedIndex = choices.findIndex(
        ({ answer }) => answer === selectedRef.current,
      );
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

  const title =
    "definition" in file
      ? `Use this project's agent ${file.definition.name}?`
      : `Use this project's /${file.name}?`;
  return (
    <Dialog title={title} maxWidth={MAX_WIDTH}>
      <box flexDirection="column" gap={1}>
        <text height={1} flexShrink={0} wrapMode="none">
          <strong>{file.path}</strong>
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
          {"definition" in file
            ? "This file came with the project. Its text would tell an agent how to work, when you select it or another agent starts it."
            : "This file came with the project. Its text would be sent as your message, with what is then in each @file it names."}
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
