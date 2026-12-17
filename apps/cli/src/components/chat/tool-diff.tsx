import { type DynamicToolUIPart, getToolName, type ToolUIPart } from "ai";
import {
  applyPatchOutput,
  editFileOutput,
  type FileChangeOutput,
  trimDiff,
  writeFileOutput,
} from "newcode-ai";
import { z } from "zod";
import { filetypeOf } from "../../lib/filetype";
import { getMarkdownSyntaxStyle } from "../../lib/markdown-style";
import { useTheme } from "../../lib/theme";

/** Lines of a diff shown before the rest waits for the key. */
const COLLAPSED_LINES = 20;

/** The key that shows every diff in full, or collapses them again. */
export const EXPAND_DIFFS_KEY = "ctrl+o";

/**
 * The diffs of what a finished file tool changed, one per file, each under
 * its file's path when there are several. Nothing for other tools, or for
 * outputs from before diffs were kept.
 */
export function ToolDiffs({
  part,
  expanded,
}: {
  part: ToolUIPart | DynamicToolUIPart;
  expanded: boolean;
}) {
  const changes = changesOf(getToolName(part), part.input, part.output);
  if (changes.length === 0) {
    return null;
  }
  return (
    <box flexDirection="column" paddingLeft={2} gap={1}>
      {changes.map(({ path, change }) => (
        <FileDiff
          key={path}
          path={path}
          change={change}
          expanded={expanded}
          isNamed={changes.length > 1}
        />
      ))}
    </box>
  );
}

function FileDiff({
  path,
  change,
  expanded,
  isNamed,
}: {
  path: string;
  change: FileChangeOutput;
  expanded: boolean;
  /** Shows the path above the diff, for a tool that changed several files. */
  isNamed: boolean;
}) {
  const theme = useTheme();
  const shown = expanded
    ? { diff: change.diff, hiddenLines: 0 }
    : trimDiff(change.diff, { maxLines: COLLAPSED_LINES });
  return (
    <box flexDirection="column">
      {isNamed ? <text fg={theme.textMuted}>{path}</text> : null}
      <diff
        diff={shown.diff}
        view="unified"
        {...filetypeOf(path)}
        syntaxStyle={getMarkdownSyntaxStyle(theme)}
        showLineNumbers
        wrapMode="char"
      />
      {shown.hiddenLines > 0 ? (
        <text fg={theme.textMuted}>
          {`${shown.hiddenLines} more lines · ${EXPAND_DIFFS_KEY} to show all diffs`}
        </text>
      ) : null}
      {change.diffTruncated && (expanded || shown.hiddenLines === 0) ? (
        <text fg={theme.textMuted}>
          The rest of this diff was too long to keep. /diff shows the turn's
          changes in full.
        </text>
      ) : null}
    </box>
  );
}

function changesOf(
  tool: string,
  input: unknown,
  output: unknown,
): { path: string; change: FileChangeOutput }[] {
  switch (tool) {
    case "edit_file":
    case "multi_edit":
    case "write_file": {
      const named = fileInput.safeParse(input);
      const parsed =
        tool === "write_file"
          ? writeFileOutput.safeParse(output)
          : editFileOutput.safeParse(output);
      if (!named.success || !parsed.success) {
        return [];
      }
      const { change } = parsed.data;
      return change === undefined ? [] : [{ path: named.data.path, change }];
    }
    case "apply_patch": {
      const parsed = applyPatchOutput.safeParse(output);
      if (!parsed.success) {
        return [];
      }
      return parsed.data.files.flatMap(({ path, change }) =>
        change === null ? [] : [{ path, change }],
      );
    }
    default:
      return [];
  }
}

const fileInput = z.object({ path: z.string() });
