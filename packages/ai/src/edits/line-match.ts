import { diffArrays } from "diff";

/**
 * Finding a block of lines in a file more loosely than word for word, and
 * putting new lines in its place as the file would have them. Shared by
 * `applyEdits` and `apply_patch`.
 */

export type LineMatcher =
  | "line-trimmed"
  | "whitespace-normalized"
  | "indentation-flexible"
  | "anchor";

export type LineEndings = "lf" | "crlf" | "mixed";

/** Mixed files are edited as they are. */
export function lineEndingsOf(content: string): LineEndings {
  const crlf = content.split("\r\n").length - 1;
  if (crlf === 0) {
    return "lf";
  }
  const lf = content.split("\n").length - 1;
  return crlf === lf ? "crlf" : "mixed";
}

export function toLf(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

export const LINE_MATCHERS: readonly {
  name: LineMatcher;
  normalize: (line: string) => string;
}[] = [
  // Trailing whitespace, which models drop.
  { name: "line-trimmed", normalize: (line) => line.trimEnd() },
  // Spacing inside a line, with the indentation as it is.
  {
    name: "whitespace-normalized",
    normalize: (line) => indentOf(line) + collapse(line),
  },
  // Indentation too: tabs for spaces, or a block without its outer indent;
  // and typographic punctuation for plain.
  { name: "indentation-flexible", normalize: loosen },
];

function collapse(line: string): string {
  return line.trim().replace(/\s+/g, " ");
}

/** Typographic quotes, dashes and spaces, as models often type them plain. */
const PLAIN_PUNCTUATION: readonly [RegExp, string][] = [
  [/[\u2018\u2019\u201A\u201B]/g, "'"],
  [/[\u201C\u201D\u201E\u201F]/g, '"'],
  [/[\u2010-\u2015\u2212]/g, "-"],
  [/\u2026/g, "..."],
  [/[\u00A0\u2007\u202F]/g, " "],
];

export function loosen(line: string): string {
  let plain = line;
  for (const [pattern, replacement] of PLAIN_PUNCTUATION) {
    plain = plain.replace(pattern, replacement);
  }
  return collapse(plain);
}

/**
 * Comparing two lines takes as many steps as their lengths multiplied, on the
 * thread that draws the screen. Lines longer than this, such as JSONL or
 * minified code, are alike only when they are the same.
 */
const MAX_COMPARED_CHARS = 1_000;

/** How alike two lines are, from 0 to 1. */
function similarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (a === b) {
    return 1;
  }
  return longest > MAX_COMPARED_CHARS ? 0 : 1 - editDistance(a, b) / longest;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(
        Math.min(
          (previous[j] ?? 0) + 1,
          (current[j - 1] ?? 0) + 1,
          (previous[j - 1] ?? 0) + cost,
        ),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/** Below this, a line between the anchors is something else. */
const ANCHOR_SIMILARITY = 0.6;
/** Below this, no line of the file is worth pointing at. */
const CLOSEST_SIMILARITY = 0.7;

/**
 * Blocks of the same length whose first and last lines match, and whose
 * lines between are mostly alike: the model misremembered a line or two.
 * At least three lines, so that two lines alone never place a block.
 */
export function findAnchoredBlocks(
  lines: readonly string[],
  search: readonly string[],
): number[] {
  const wanted = search.map(loosen);
  const first = wanted[0];
  const last = wanted.at(-1);
  if (wanted.length < 3 || !first || !last) {
    return [];
  }
  const starts: number[] = [];
  const loose = lines.map(loosen);
  for (let start = 0; start + wanted.length <= loose.length; start++) {
    const block = loose.slice(start, start + wanted.length);
    if (block[0] !== first || block.at(-1) !== last) {
      continue;
    }
    const between = wanted.slice(1, -1);
    const alike =
      between.reduce(
        (sum, line, offset) => sum + similarity(line, block[offset + 1] ?? ""),
        0,
      ) / between.length;
    if (alike >= ANCHOR_SIMILARITY) {
      starts.push(start);
    }
  }
  return starts;
}

/** How much of a line tells whether it is the one the model meant. */
const CLOSEST_CHARS = 200;
/** About a third of a second of comparing; the rest isn't looked at. */
const CLOSEST_MAX_STEPS = 50_000_000;

/** The file's lines most like `search`, for the model to try again. */
export function closestLines(
  lines: readonly string[],
  search: readonly string[],
): { line: number; text: string } | null {
  const first = search.find((line) => line.trim() !== "");
  if (first === undefined) {
    return null;
  }
  const wanted = loosen(first);
  const wantedStart = wanted.slice(0, CLOSEST_CHARS);
  let steps = 0;
  let best: { index: number; score: number } | null = null;
  for (const [index, line] of lines.entries()) {
    const candidate = loosen(line);
    // Too different in length to be alike enough.
    if (
      Math.min(candidate.length, wanted.length) <
      CLOSEST_SIMILARITY * Math.max(candidate.length, wanted.length)
    ) {
      continue;
    }
    const candidateStart = candidate.slice(0, CLOSEST_CHARS);
    steps += candidateStart.length * wantedStart.length;
    if (steps > CLOSEST_MAX_STEPS) {
      break;
    }
    const score = similarity(candidateStart, wantedStart);
    if (score >= CLOSEST_SIMILARITY && (best === null || score > best.score)) {
      best = { index, score };
    }
  }
  if (best === null) {
    return null;
  }
  const offset = search.indexOf(first);
  const start = Math.max(0, best.index - offset);
  return {
    line: start + 1,
    text: lines.slice(start, start + search.length).join("\n"),
  };
}

/** Text as lines, and whether it ended with a line break. */
export type Lines = { lines: string[]; endsWithBreak: boolean };

export function splitLines(text: string): Lines {
  const endsWithBreak = text.endsWith("\n");
  const body = endsWithBreak ? text.slice(0, -1) : text;
  return { lines: body.split("\n"), endsWithBreak };
}

/**
 * Where `search` starts in `lines`, as indexes from `from` on, without
 * overlaps.
 */
export function findBlocks(
  lines: readonly string[],
  search: readonly string[],
  normalize: (line: string) => string,
  from = 0,
): number[] {
  const wanted = search.map(normalize);
  const starts: number[] = [];
  let start = from;
  while (start + wanted.length <= lines.length) {
    const isMatch = wanted.every(
      (line, offset) => normalize(lines[start + offset] ?? "") === line,
    );
    if (isMatch) {
      starts.push(start);
      start += wanted.length;
    } else {
      start++;
    }
  }
  return starts;
}

/**
 * Puts `replacement` in place of each block. As with an exact match, the
 * line break after a block goes too if `oldString` ended with one.
 */
export function replaceBlocks(
  file: Lines,
  starts: readonly number[],
  search: Lines,
  replacement: Lines,
): string {
  const out: string[] = [];
  let next = 0;
  for (const start of starts) {
    out.push(...file.lines.slice(next, start));
    const block = file.lines.slice(start, start + search.lines.length);
    const lines = fitToBlock(search.lines, replacement.lines, block);
    // Without a break after it, the replacement runs into the next line.
    const joinsNext =
      search.endsWithBreak &&
      !replacement.endsWithBreak &&
      start + search.lines.length < file.lines.length;
    if (joinsNext) {
      const following = file.lines[start + search.lines.length] ?? "";
      out.push(...lines.slice(0, -1), `${lines.at(-1) ?? ""}${following}`);
      next = start + search.lines.length + 1;
    } else {
      out.push(...lines);
      next = start + search.lines.length;
    }
  }
  out.push(...file.lines.slice(next));
  return out.join("\n") + (file.endsWithBreak ? "\n" : "");
}

/**
 * The replacement's lines, where each line the model kept from `search` is
 * the file's own line, whitespace and all.
 */
export function fitToBlock(
  search: readonly string[],
  replacement: readonly string[],
  block: readonly string[],
): string[] {
  const indent = reindenter(search, replacement, block);
  const out: string[] = [];
  let at = 0;
  /** The lines just taken out, which the next added lines may replace. */
  let removedFrom: number | null = null;
  for (const change of diffArrays([...search], [...replacement])) {
    if (change.removed) {
      removedFrom = at;
      at += change.value.length;
      continue;
    }
    if (change.added) {
      const replaces =
        removedFrom !== null && at - removedFrom === change.value.length
          ? removedFrom
          : null;
      out.push(
        ...change.value.map((line, offset) =>
          replaces === null
            ? indent(line)
            : withUnseenEnd(indent(line), search, block, replaces + offset),
        ),
      );
    } else {
      out.push(...block.slice(at, at + change.value.length));
      at += change.value.length;
    }
    removedFrom = null;
  }
  return out;
}

/**
 * A changed line, with the whitespace at the end of the file's line it
 * replaces when the model didn't see it: neither its old nor its new line
 * has any. Not for a blank line, which stays empty.
 */
function withUnseenEnd(
  line: string,
  search: readonly string[],
  block: readonly string[],
  index: number,
): string {
  const fileEnd = trailingSpaceOf(block[index]);
  const modelEnd = trailingSpaceOf(search[index]);
  const isBlank = line.trim() === "";
  return !isBlank &&
    fileEnd !== "" &&
    modelEnd === "" &&
    trailingSpaceOf(line) === ""
    ? line + fileEnd
    : line;
}

function trailingSpaceOf(line: string | undefined): string {
  return line === undefined ? "" : (/\s*$/.exec(line)?.[0] ?? "");
}

// Indentation -----------------------------------------------------------------

/** Columns a tab counts for when comparing indentation. */
const TAB_COLUMNS = 4;

export function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? "";
}

function columnsOf(indent: string): number {
  let columns = 0;
  for (const char of indent) {
    columns += char === "\t" ? TAB_COLUMNS : 1;
  }
  return columns;
}

/**
 * Indents a new line as the file is indented, when the model's indentation
 * differs: a level of the model's becomes a level of the file's, counted from
 * the block's least indented line.
 */
function reindenter(
  search: readonly string[],
  replacement: readonly string[],
  block: readonly string[],
): (line: string) => string {
  const pairs = search.flatMap((line, index) => {
    const fileLine = block[index];
    return line.trim() === "" || fileLine === undefined
      ? []
      : [{ model: indentOf(line), file: indentOf(fileLine) }];
  });
  const [base] = pairs.toSorted(
    (a, b) => columnsOf(a.model) - columnsOf(b.model),
  );
  if (base === undefined || pairs.every(({ model, file }) => model === file)) {
    return (line) => line;
  }
  const modelBase = columnsOf(base.model);
  const modelUnit =
    smallestStep(
      [...search, ...replacement].filter((line) => line.trim() !== ""),
      modelBase,
    ) ?? TAB_COLUMNS;
  const fileLines = block.filter((line) => line.trim() !== "");
  const usesTabs = fileLines.some((line) => line.startsWith("\t"));
  const fileBase = columnsOf(base.file);
  const fileUnit = usesTabs
    ? TAB_COLUMNS
    : (smallestStep(
        fileLines,
        Math.min(...fileLines.map((line) => columnsOf(indentOf(line)))),
      ) ?? modelUnit);

  return function indent(line) {
    if (line.trim() === "") {
      return line.trim();
    }
    const offset = columnsOf(indentOf(line)) - modelBase;
    const levels = Math.floor(offset / modelUnit);
    const extra = offset - levels * modelUnit;
    const columns = Math.max(0, fileBase + levels * fileUnit) + extra;
    const prefix = usesTabs
      ? "\t".repeat(Math.floor(columns / TAB_COLUMNS)) +
        " ".repeat(columns % TAB_COLUMNS)
      : " ".repeat(columns);
    return prefix + line.trimStart();
  };
}

/** The smallest step in indentation above `base`, of two columns or more. */
function smallestStep(lines: readonly string[], base: number): number | null {
  const steps = lines
    .map((line) => columnsOf(indentOf(line)) - base)
    .filter((step) => step >= 2);
  return steps.length === 0 ? null : Math.min(...steps);
}
