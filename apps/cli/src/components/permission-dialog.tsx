import { useTerminalDimensions } from "@opentui/react";
import type { PermissionAnswer, PermissionRequest } from "newcode-ai/client";
import { useEffect, useRef, useState } from "react";
import { oneLine } from "../lib/one-line";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { wrapText } from "../lib/wrap-text";
import { Dialog, getDialogColors, useDialog } from "./dialog";

const CHOICES = [
  { allow: "once", label: "Once", meaning: "run it this time" },
  {
    allow: "session",
    label: "This session",
    meaning: "don't ask about this again until newcode closes",
  },
  {
    allow: "project",
    label: "This project",
    meaning: "never ask about this again here",
  },
  { allow: "no", label: "No", meaning: "and say what to do instead" },
] as const;

type Choice = (typeof CHOICES)[number];

/** A subagent's question is answered for the other agents too. */
function meaningOf(choice: Choice, askedBy: PermissionRequest["askedBy"]) {
  return choice.allow === "session" && askedBy !== null
    ? "don't ask any agent about this until newcode closes"
    : choice.meaning;
}

const MAX_WIDTH = 84;

/** Rows around the list: the dialog's own, the answers and the hints. */
const OTHER_ROWS = 18;
/** The line that says which subagent asks, and the gap under it. */
const ASKED_BY_ROWS = 2;

type Line = { command?: string; reason?: string; context?: string };

/** A rule can ask about any file; only a secret has to be answered. */
function readingTitle({ questions }: PermissionRequest): string {
  const files = questions.length > 1 ? "these files" : "this file";
  return `Send ${files} to the model provider?`;
}

/** What is asked, as lines that fit. */
function linesOf(
  { tool, subject, questions }: PermissionRequest,
  width: number,
): Line[] {
  const lines = questions.flatMap(({ text, reason }): Line[] => {
    const command = oneLine(text, Number.POSITIVE_INFINITY);
    const isShort = Bun.stringWidth(`${command}  ${reason}`) <= width;
    return isShort
      ? [{ command, reason: `  ${reason}` }]
      : [
          ...wrapText(command, width).map((part) => ({ command: part })),
          ...wrapText(`  ${reason}`, width).map((part) => ({ reason: part })),
        ];
  });
  const isPart =
    tool === "bash" && questions.every(({ text }) => text !== subject);
  return isPart
    ? [
        ...lines,
        {},
        ...wrapText(`Part of: ${oneLine(subject)}`, width).map((context) => ({
          context,
        })),
      ]
    : lines;
}

/**
 * Asks whether a tool call may run. No answer is selected: an Enter meant for
 * something else must not allow it. Closing the dialog means no. What doesn't
 * fit is on more pages, and can only be allowed after all of them were shown.
 */
export function PermissionDialog({
  request,
  onAnswer,
}: {
  request: PermissionRequest;
  /** Called once. */
  onAnswer: (answer: PermissionAnswer) => void;
}) {
  const theme = useTheme();
  const { background } = getDialogColors(theme);
  const { closeDialog } = useDialog();
  const [selected, setSelected] = useState<Choice["allow"] | null>(null);
  const [page, setPage] = useState(0);
  const [lastPageSeen, setLastPageSeen] = useState(0);
  /** The user is typing what to do instead. */
  const [isRefusing, setIsRefusing] = useState(false);
  const onAnswerRef = useRef<typeof onAnswer | null>(onAnswer);

  const { width, height } = useTerminalDimensions();
  const lines = linesOf(
    request,
    Math.max(20, Math.min(MAX_WIDTH, Math.floor(width * 0.8)) - 8),
  );
  const { askedBy } = request;
  const linesPerPage = Math.max(
    3,
    height - OTHER_ROWS - (askedBy === null ? 0 : ASKED_BY_ROWS),
  );
  const pages = Math.ceil(lines.length / linesPerPage);
  const shownPage = Math.min(page, pages - 1);
  const isAllSeen = lastPageSeen >= pages - 1;
  const choices = CHOICES.filter(({ allow }) => {
    switch (allow) {
      case "no":
        return true;
      case "once":
        return isAllSeen;
      default:
        return pages === 1 && request.canRemember;
    }
  });
  const selectedIndex = choices.findIndex(({ allow }) => allow === selected);

  function turnTo(next: number) {
    const within = Math.max(0, Math.min(pages - 1, next));
    setPage(within);
    setLastPageSeen((last) => Math.max(last, within));
  }

  function answer(given: PermissionAnswer) {
    onAnswerRef.current?.(given);
    onAnswerRef.current = null;
    closeDialog();
  }

  function choose({ allow }: Choice) {
    if (allow === "no") {
      setIsRefusing(true);
    } else {
      answer({ allow });
    }
  }

  useEffect(
    () => () => {
      onAnswerRef.current?.({ allow: "no", feedback: null });
      onAnswerRef.current = null;
    },
    [],
  );

  const { isFocused } = useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    onKey: (key) => {
      if (isRefusing) {
        return false;
      }
      switch (key.name) {
        case "up": {
          const next = selectedIndex === -1 ? choices.length : selectedIndex;
          setSelected(choices[Math.max(0, next - 1)]?.allow ?? null);
          return true;
        }
        case "down": {
          const next = Math.min(choices.length - 1, selectedIndex + 1);
          setSelected(choices[next]?.allow ?? null);
          return true;
        }
        case "left":
        case "pageup":
          turnTo(shownPage - 1);
          return true;
        case "right":
        case "pagedown":
          turnTo(shownPage + 1);
          return true;
        case "return":
        case "enter": {
          const choice = choices[selectedIndex];
          if (choice !== undefined) {
            choose(choice);
          }
          return true;
        }
        default:
          return false;
      }
    },
  });

  const isCommand = request.tool === "bash";
  const from = shownPage * linesPerPage;

  return (
    <Dialog
      title={
        isCommand
          ? "Run this command?"
          : request.tool === "read_file"
            ? readingTitle(request)
            : request.questions.length > 1
              ? "Change these files?"
              : "Change this file?"
      }
      maxWidth={MAX_WIDTH}
    >
      <box flexDirection="column" gap={1}>
        {askedBy === null ? null : (
          <text height={1} flexShrink={0} wrapMode="none">
            {`Asked by the ${askedBy} subagent`}
          </text>
        )}
        <box flexDirection="column" flexShrink={0}>
          {lines.slice(from, from + linesPerPage).map((line, index) => (
            <text
              // biome-ignore lint/suspicious/noArrayIndexKey: lines can repeat
              key={index}
              height={1}
              flexShrink={0}
              wrapMode="none"
            >
              <strong>{line.command ?? ""}</strong>
              <span fg={theme.warn}>{line.reason ?? ""}</span>
              <span fg={theme.textMuted}>{line.context ?? ""}</span>
            </text>
          ))}
          {pages > 1 ? (
            <text height={1} flexShrink={0} wrapMode="none" fg={theme.warn}>
              {`Page ${shownPage + 1} of ${pages}${isAllSeen ? " · ←→ turn" : " · → shows the rest, then you can allow it"}`}
            </text>
          ) : null}
        </box>
        {isRefusing ? (
          <input
            placeholder="What should it do instead? (optional)"
            focused={isFocused}
            // OpenTUI also types this event for a form's submit.
            onSubmit={(value: unknown) =>
              answer({
                allow: "no",
                feedback:
                  typeof value === "string" && value.trim() !== ""
                    ? value.trim()
                    : null,
              })
            }
            backgroundColor={background}
            focusedBackgroundColor={background}
            textColor={theme.text}
            focusedTextColor={theme.text}
            placeholderColor={theme.textMuted}
            cursorColor={theme.cursor}
          />
        ) : (
          <box flexDirection="column" flexShrink={0}>
            {choices.map((choice) => (
              <text key={choice.allow} onMouseDown={() => choose(choice)}>
                <span
                  fg={
                    selected === choice.allow ? theme.success : theme.textMuted
                  }
                >
                  {selected === choice.allow ? "❯ " : "  "}
                </span>
                <strong>{choice.label}</strong>
                <span fg={theme.textSecondary}>
                  {`  ${meaningOf(choice, askedBy)}`}
                </span>
              </text>
            ))}
          </box>
        )}
        <text fg={theme.textMuted} wrapMode="word">
          {isRefusing
            ? "enter send · esc just say no"
            : `↑↓ choose · enter confirm · esc no${request.canRemember && pages === 1 ? " · /permissions takes an answer back" : ""}`}
        </text>
      </box>
    </Dialog>
  );
}
