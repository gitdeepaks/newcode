import type { ScrollBoxRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import type { FileDiff, TurnDiff } from "newcode-ai/client";
import { useRef } from "react";
import { filetypeOf } from "../lib/filetype";
import { getMarkdownSyntaxStyle } from "../lib/markdown-style";
import { type Theme, useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { fromTurn, listed } from "../lib/undo-summary";
import { Dialog } from "./dialog";

/** Rows the dialog's own frame, title and footer take. */
const FRAME_ROWS = 12;
const PAGE_ROWS = 10;

/** `/diff`: what one Turn changed, file by file. */
export function DiffDialog({ diff }: { diff: TurnDiff }) {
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

  const title = `${diff.undone ? "Undone: changes" : "Changes"}${fromTurn(diff.prompt)}`;

  return (
    <Dialog title={title} maxWidth={140}>
      <box flexDirection="column" gap={1}>
        <text fg={theme.textSecondary} wrapMode="word">
          {summarize(diff.files)}
        </text>
        <scrollbox ref={scrollboxRef} height={Math.max(6, height - FRAME_ROWS)}>
          {diff.files.map((file) => (
            <box key={file.path} flexDirection="column" paddingBottom={1}>
              <text>
                <strong>{file.path}</strong>
                <span fg={STATUS_COLOR[file.status](theme)}>
                  {` ${file.status}`}
                </span>
              </text>
              {file.patch === null ? (
                <text fg={theme.textMuted}>Binary, or too big to show.</text>
              ) : (
                <diff
                  diff={file.patch}
                  view="unified"
                  {...filetypeOf(file.path)}
                  syntaxStyle={getMarkdownSyntaxStyle(theme)}
                  showLineNumbers
                  wrapMode="char"
                />
              )}
            </box>
          ))}
        </scrollbox>
        {diff.uncovered.length > 0 ? (
          <text fg={theme.warn} wrapMode="word">
            {listed("Changed, but not recorded", diff.uncovered)}
          </text>
        ) : null}
        <text fg={theme.textMuted} wrapMode="word">
          ↑↓ scroll pgup pgdn page esc close
        </text>
      </box>
    </Dialog>
  );
}

/** How many rows each key moves what a dialog shows. */
export const SCROLL_KEYS: Partial<Record<string, number>> = {
  up: -1,
  down: 1,
  pageup: -PAGE_ROWS,
  pagedown: PAGE_ROWS,
};

const STATUS_COLOR = {
  added: (theme) => theme.success,
  modified: (theme) => theme.warn,
  deleted: (theme) => theme.danger,
} satisfies Record<FileDiff["status"], (theme: Theme) => string>;

function summarize(files: readonly FileDiff[]): string {
  const count = (status: FileDiff["status"]) =>
    files.filter((file) => file.status === status).length;
  const parts = [
    [count("added"), "added"],
    [count("modified"), "changed"],
    [count("deleted"), "deleted"],
  ] as const;
  const named = parts.flatMap(([n, label]) =>
    n === 0 ? [] : [`${n} ${label}`],
  );
  return named.length === 0
    ? "No file is different from before the turn."
    : `${files.length} ${files.length === 1 ? "file" : "files"}: ${named.join(", ")}`;
}
