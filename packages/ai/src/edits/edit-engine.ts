import { describeChange, type FileChange } from "./file-diff";
import {
  closestLines,
  findAnchoredBlocks,
  findBlocks,
  LINE_MATCHERS,
  type LineEndings,
  type LineMatcher,
  lineEndingsOf,
  replaceBlocks,
  splitLines,
  toLf,
} from "./line-match";
import { withoutCopiedNumbers, withoutStrayNumbers } from "./line-numbers";

/** One replacement the model asks for. */
export type Edit = {
  oldString: string;
  newString: string;
  replaceAll?: boolean | undefined;
};

/** How an edit's `oldString` was found, from strictest to loosest. */
export type MatchedBy = "exact" | LineMatcher;

export type EditError =
  | {
      kind: "not_found";
      edit: number;
      /** The file's line most like the first of `oldString`, if any is. */
      closest: { line: number; text: string } | null;
    }
  | { kind: "ambiguous"; edit: number; lines: number[] };

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export type AppliedEdits = {
  content: string;
  /** What changed: a unified diff, and the line counts. */
  change: FileChange;
  /** Over all edits. */
  replacements: number;
  /** For each edit, in order. */
  matchedBy: MatchedBy[];
};

/**
 * Applies the edits in order, each to the result of the one before. All or
 * nothing: an edit that can't be placed fails them all.
 *
 * An `oldString` that isn't in the file word for word is looked for by
 * whole lines, more loosely at each step (see `LINE_MATCHERS`). Lines the
 * model copied unchanged into `newString` then keep the file's own text.
 * `path` names the file in the diff's headers.
 */
export function applyEdits(
  content: string,
  edits: readonly Edit[],
  path = "file",
): Result<AppliedEdits, EditError> {
  const endings = lineEndingsOf(content);
  let current = endings === "crlf" ? toLf(content) : content;
  let replacements = 0;
  const matchedBy: MatchedBy[] = [];
  for (const [index, edit] of edits.entries()) {
    const applied = applyNumbered(current, inEndings(edit, endings), index);
    if (!applied.ok) {
      return applied;
    }
    current = applied.value.content;
    replacements += applied.value.replacements;
    matchedBy.push(applied.value.matchedBy);
  }
  const after = endings === "crlf" ? current.replaceAll("\n", "\r\n") : current;
  return {
    ok: true,
    value: {
      content: after,
      change: describeChange(path, content, after),
      replacements,
      matchedBy,
    },
  };
}

/**
 * The edit in the line endings it is applied in: models write LF, and now
 * and then CRLF, whatever the file has.
 */
function inEndings(edit: Edit, endings: LineEndings): Edit {
  return endings === "mixed"
    ? edit
    : {
        ...edit,
        oldString: toLf(edit.oldString),
        newString: toLf(edit.newString),
      };
}

/** Applies an edit, without line numbers the model copied into it. */
function applyNumbered(
  content: string,
  edit: Edit,
  index: number,
): Result<AppliedEdit, EditError> {
  const lines = {
    oldLines: edit.oldString.split("\n"),
    newLines: edit.newString.split("\n"),
  };
  const newLines = withoutStrayNumbers(lines, content.split("\n"));
  const asGiven = applyEdit(
    content,
    { ...edit, newString: newLines.join("\n") },
    index,
  );
  if (asGiven.ok || asGiven.error.kind !== "not_found") {
    return asGiven;
  }
  const plain = withoutCopiedNumbers(lines);
  return plain === null
    ? asGiven
    : applyEdit(
        content,
        {
          ...edit,
          oldString: plain.oldLines.join("\n"),
          newString: plain.newLines.join("\n"),
        },
        index,
      );
}

type AppliedEdit = {
  content: string;
  replacements: number;
  matchedBy: MatchedBy;
};

function applyEdit(
  content: string,
  edit: Edit,
  index: number,
): Result<AppliedEdit, EditError> {
  const starts = occurrences(content, edit.oldString);
  if (starts.length > 0) {
    if (starts.length > 1 && edit.replaceAll !== true) {
      return ambiguous(
        index,
        starts.map((start) => lineAt(content, start)),
      );
    }
    return {
      ok: true,
      value: {
        content: content.split(edit.oldString).join(edit.newString),
        replacements: starts.length,
        matchedBy: "exact",
      },
    };
  }

  const file = splitLines(content);
  const search = splitLines(edit.oldString);
  if (search.lines.every((line) => line.trim() === "")) {
    return notFound(index, file.lines, search.lines);
  }
  for (const matcher of LINE_MATCHERS) {
    const blocks = findBlocks(file.lines, search.lines, matcher.normalize);
    if (blocks.length === 0) {
      continue;
    }
    if (blocks.length > 1 && edit.replaceAll !== true) {
      return ambiguous(
        index,
        blocks.map((start) => start + 1),
      );
    }
    return {
      ok: true,
      value: {
        content: replaceBlocks(
          file,
          blocks,
          search,
          splitLines(edit.newString),
        ),
        replacements: blocks.length,
        matchedBy: matcher.name,
      },
    };
  }
  const anchored = findAnchoredBlocks(file.lines, search.lines);
  if (anchored.length > 1) {
    return ambiguous(
      index,
      anchored.map((start) => start + 1),
    );
  }
  const [start] = anchored;
  if (start !== undefined && edit.replaceAll !== true) {
    return {
      ok: true,
      value: {
        content: replaceBlocks(
          file,
          [start],
          search,
          splitLines(edit.newString),
        ),
        replacements: 1,
        matchedBy: "anchor",
      },
    };
  }
  return notFound(index, file.lines, search.lines);
}

function notFound(
  edit: number,
  lines: readonly string[],
  search: readonly string[],
): { ok: false; error: EditError } {
  return {
    ok: false,
    error: { kind: "not_found", edit, closest: closestLines(lines, search) },
  };
}

function ambiguous(
  edit: number,
  lines: number[],
): { ok: false; error: EditError } {
  return { ok: false, error: { kind: "ambiguous", edit, lines } };
}

// Exact -----------------------------------------------------------------------

function occurrences(haystack: string, needle: string): number[] {
  const starts: number[] = [];
  let from = 0;
  while (needle.length > 0) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) {
      break;
    }
    starts.push(index);
    from = index + needle.length;
  }
  return starts;
}

/** The 1-based line an offset is on. */
function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}
