import type { Result } from "./edit-engine";
import {
  closestLines,
  findBlocks,
  fitToBlock,
  LINE_MATCHERS,
  lineEndingsOf,
  toLf,
} from "./line-match";
import { withoutCopiedNumbers, withoutStrayNumbers } from "./line-numbers";

/**
 * A patch in the format OpenAI's models are trained on for `apply_patch`
 * (Codex's `*** Begin Patch`): files added, deleted, or updated by hunks of
 * context, `-` and `+` lines.
 */
export type PatchOperation =
  | { kind: "add"; path: string; content: string }
  | { kind: "delete"; path: string }
  | {
      kind: "update";
      path: string;
      /** Where the file goes, if it moves too. */
      moveTo: string | null;
      hunks: Hunk[];
    };

export type Hunk = {
  /** The line after `@@`, looked for before the hunk's own lines. */
  context: string | null;
  oldLines: string[];
  newLines: string[];
  /** `*** End of File`: the hunk's lines end the file. */
  atEndOfFile: boolean;
};

export type HunkError = {
  hunk: number;
  reason: "context not found" | "lines not found";
  closest: { line: number; text: string } | null;
};

const BEGIN = "*** Begin Patch";
const END = "*** End Patch";
const ADD = "*** Add File: ";
const DELETE = "*** Delete File: ";
const UPDATE = "*** Update File: ";
const MOVE = "*** Move to: ";
const END_OF_FILE = "*** End of File";

/** The patch's operations, or what is wrong with it and where. */
export function parsePatch(text: string): Result<PatchOperation[], string> {
  const lines = unwrap(text.split("\n").map((line) => line.replace(/\r$/, "")));
  if (lines[0]?.trim() !== BEGIN) {
    return { ok: false, error: `the patch must start with ${BEGIN}` };
  }
  const operations: PatchOperation[] = [];
  let at = 1;
  const fail = (message: string) => ({
    ok: false as const,
    error: `line ${at + 1 + offsetOf(text)}: ${message}`,
  });

  while (at < lines.length) {
    const line = lines[at] ?? "";
    if (line.trim() === END) {
      return { ok: true, value: operations };
    }
    if (line.startsWith(ADD)) {
      const path = line.slice(ADD.length).trim();
      const content: string[] = [];
      at++;
      while (at < lines.length && !isHeader(lines[at] ?? "")) {
        const added = lines[at] ?? "";
        if (!added.startsWith("+")) {
          return fail(
            `every line of an added file starts with +, found \`${added}\``,
          );
        }
        content.push(added.slice(1));
        at++;
      }
      operations.push({
        kind: "add",
        path,
        content: content.length === 0 ? "" : `${content.join("\n")}\n`,
      });
    } else if (line.startsWith(DELETE)) {
      operations.push({
        kind: "delete",
        path: line.slice(DELETE.length).trim(),
      });
      at++;
    } else if (line.startsWith(UPDATE)) {
      const path = line.slice(UPDATE.length).trim();
      at++;
      let moveTo: string | null = null;
      if ((lines[at] ?? "").startsWith(MOVE)) {
        moveTo = (lines[at] ?? "").slice(MOVE.length).trim();
        at++;
      }
      const hunks: Hunk[] = [];
      while (at < lines.length && !isHeader(lines[at] ?? "")) {
        const hunkLine = lines[at] ?? "";
        let hunk = hunks.at(-1);
        if (hunkLine.startsWith("@@")) {
          const context = hunkLine.slice(2).trim();
          hunks.push(emptyHunk(context === "" ? null : context));
        } else if (hunkLine.trim() === END_OF_FILE) {
          if (hunk === undefined) {
            return fail(`${END_OF_FILE} before any change`);
          }
          hunk.atEndOfFile = true;
        } else {
          if (hunk === undefined || hunk.atEndOfFile) {
            hunk = emptyHunk(null);
            hunks.push(hunk);
          }
          const sign = hunkLine[0] ?? " ";
          const body = hunkLine.slice(1);
          if (sign === " " || hunkLine === "") {
            hunk.oldLines.push(body);
            hunk.newLines.push(body);
          } else if (sign === "-") {
            hunk.oldLines.push(body);
          } else if (sign === "+") {
            hunk.newLines.push(body);
          } else {
            return fail(
              `a line of a change starts with a space, - or +, found \`${hunkLine}\``,
            );
          }
        }
        at++;
      }
      if (hunks.length === 0 && moveTo === null) {
        return fail(`${UPDATE}${path} changes nothing`);
      }
      operations.push({ kind: "update", path, moveTo, hunks });
    } else {
      return fail(
        `expected ${ADD.trim()}, ${DELETE.trim()} or ${UPDATE.trim()}, found \`${line}\``,
      );
    }
    if (operations.at(-1)?.path === "") {
      return fail("a file without a path");
    }
  }
  return { ok: false, error: `the patch must end with ${END}` };
}

/** Every path a patch changes, a move's both. */
export function pathsOfPatch(operations: readonly PatchOperation[]): string[] {
  return operations.flatMap((operation) =>
    operation.kind === "update" && operation.moveTo !== null
      ? [operation.path, operation.moveTo]
      : [operation.path],
  );
}

function emptyHunk(context: string | null): Hunk {
  return { context, oldLines: [], newLines: [], atEndOfFile: false };
}

function isHeader(line: string): boolean {
  return (
    [ADD, DELETE, UPDATE].some((header) => line.startsWith(header)) ||
    line.trim() === END
  );
}

/** Without blank lines around it, or the heredoc a shell command needs. */
function unwrap(lines: string[]): string[] {
  let first = lines.findIndex((line) => line.trim() !== "");
  let last = lines.findLastIndex((line) => line.trim() !== "");
  if (first === -1) {
    return [];
  }
  if (/^<<\s*['"]?\w+['"]?\s*$/.test(lines[first] ?? "") && first < last) {
    first++;
    last--;
  }
  return lines.slice(first, last + 1);
}

/** Lines `unwrap` took off the top, so line numbers match the model's. */
function offsetOf(text: string): number {
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.trim() !== "");
  return (
    Math.max(0, first) +
    (/^<<\s*['"]?\w+['"]?\s*$/.test(lines[first] ?? "") ? 1 : 0)
  );
}

/** Each matcher, from exact lines to the loosest. */
const HUNK_MATCHERS = [{ normalize: (line: string) => line }, ...LINE_MATCHERS];

/**
 * Applies an update's hunks in order: each is looked for after the one
 * before, as Codex does, from exact lines to loose ones.
 */
export function applyHunks(
  content: string,
  hunks: readonly Hunk[],
): Result<string, HunkError> {
  const endings = lineEndingsOf(content);
  const text = endings === "crlf" ? toLf(content) : content;
  const endsWithBreak = text === "" || text.endsWith("\n");
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  const lines = text === "" ? [] : body.split("\n");
  let cursor = 0;

  for (const [index, given] of hunks.entries()) {
    let hunk = { ...given, newLines: withoutStrayNumbers(given, lines) };
    if (hunk.context !== null) {
      const context = [hunk.context];
      const plain = withoutCopiedNumbers({ oldLines: context, newLines: [] });
      const found =
        seek(lines, context, cursor, false) ??
        (plain && seek(lines, plain.oldLines, cursor, false));
      if (found === null) {
        return {
          ok: false,
          error: {
            hunk: index,
            reason: "context not found",
            closest: closestLines(lines, [hunk.context]),
          },
        };
      }
      cursor = found + 1;
    }
    if (hunk.oldLines.length === 0) {
      const at = hunk.context === null ? lines.length : cursor;
      lines.splice(at, 0, ...hunk.newLines);
      cursor = at + hunk.newLines.length;
      continue;
    }
    let start = seek(lines, hunk.oldLines, cursor, hunk.atEndOfFile);
    const plain = start === null ? withoutCopiedNumbers(hunk) : null;
    if (plain !== null) {
      hunk = { ...hunk, ...plain };
      start = seek(lines, hunk.oldLines, cursor, hunk.atEndOfFile);
    }
    // Models put a blank line after a hunk, which reads as one of the file's.
    while (start === null && endsWithBlank(hunk)) {
      hunk = withoutLastLine(hunk);
      start = seek(lines, hunk.oldLines, cursor, hunk.atEndOfFile);
    }
    if (start === null) {
      return {
        ok: false,
        error: {
          hunk: index,
          reason: "lines not found",
          closest: closestLines(lines, (plain ?? given).oldLines),
        },
      };
    }
    const block = lines.slice(start, start + hunk.oldLines.length);
    const replacement = fitToBlock(hunk.oldLines, hunk.newLines, block);
    lines.splice(start, hunk.oldLines.length, ...replacement);
    cursor = start + replacement.length;
  }

  const joined =
    lines.join("\n") + (endsWithBreak && lines.length > 0 ? "\n" : "");
  return {
    ok: true,
    value: endings === "crlf" ? joined.replaceAll("\n", "\r\n") : joined,
  };
}

/** Whether a hunk has lines, and after them a blank one it keeps. */
function endsWithBlank({ oldLines, newLines }: Hunk): boolean {
  return (
    oldLines.length > 1 && oldLines.at(-1) === "" && newLines.at(-1) === ""
  );
}

function withoutLastLine(hunk: Hunk): Hunk {
  return {
    ...hunk,
    oldLines: hunk.oldLines.slice(0, -1),
    newLines: hunk.newLines.slice(0, -1),
  };
}

/**
 * The first place from `from` where `search` is, by the strictest matcher
 * that finds it; at the end of the file if `atEnd` and it is there.
 */
function seek(
  lines: readonly string[],
  search: readonly string[],
  from: number,
  atEnd: boolean,
): number | null {
  for (const { normalize } of HUNK_MATCHERS) {
    const starts = findBlocks(lines, search, normalize, from);
    const last = lines.length - search.length;
    if (atEnd && starts.includes(last)) {
      return last;
    }
    const [first] = starts;
    if (first !== undefined) {
      return first;
    }
  }
  return null;
}
