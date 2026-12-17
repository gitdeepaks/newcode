import { structuredPatch } from "diff";

/** What a tool changed in one file, for the model and the user. */
export type FileChange = {
  /** Unified diff, without line ending changes; cut at `DIFF_MAX_BYTES`. */
  diff: string;
  linesAdded: number;
  linesRemoved: number;
  /** Lines of the file after the change. */
  totalLines: number;
  diffTruncated: boolean;
};

/** A diff stays in the Session and, for edits, goes to the model. */
const DIFF_MAX_BYTES = 16 * 1024;
const CONTEXT_LINES = 3;
/** A rewrite of a big file can take seconds to diff; the tool can't wait. */
const DIFF_TIME_LIMIT_MS = 500;

/** `before` is null for a file that didn't exist. */
export function describeChange(
  path: string,
  before: string | null,
  after: string,
): FileChange {
  const patch = structuredPatch(
    before === null ? "/dev/null" : path,
    path,
    before ?? "",
    after,
    undefined,
    undefined,
    {
      context: CONTEXT_LINES,
      stripTrailingCr: true,
      timeout: DIFF_TIME_LIMIT_MS,
    },
  );
  if (patch === undefined) {
    return {
      diff: "",
      linesAdded: 0,
      linesRemoved: 0,
      totalLines: countLines(after),
      diffTruncated: true,
    };
  }
  const lines = [`--- ${patch.oldFileName}`, `+++ ${patch.newFileName}`];
  let linesAdded = 0;
  let linesRemoved = 0;
  for (const hunk of patch.hunks) {
    lines.push(
      `@@ -${range(hunk.oldStart, hunk.oldLines)} +${range(hunk.newStart, hunk.newLines)} @@`,
    );
    for (const line of hunk.lines) {
      // "\ No newline at end of file" says nothing the user needs.
      if (line.startsWith("\\")) {
        continue;
      }
      lines.push(line);
      if (line.startsWith("+")) {
        linesAdded++;
      } else if (line.startsWith("-")) {
        linesRemoved++;
      }
    }
  }
  const trimmed = trimDiff(`${lines.join("\n")}\n`, {
    maxBytes: DIFF_MAX_BYTES,
  });
  return {
    diff: trimmed.diff,
    linesAdded,
    linesRemoved,
    totalLines: countLines(after),
    diffTruncated: trimmed.hiddenLines > 0,
  };
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

type HunkStart = { start: number; count: number };

/**
 * The start of a unified diff, at most `maxLines` lines of changes or
 * `maxBytes` in all. The last hunk's header is rewritten to count only the
 * lines kept, so the diff still parses.
 */
export function trimDiff(
  diff: string,
  {
    maxLines = Number.POSITIVE_INFINITY,
    maxBytes = Number.POSITIVE_INFINITY,
  }: { maxLines?: number; maxBytes?: number },
): { diff: string; hiddenLines: number } {
  const lines = diff.endsWith("\n")
    ? diff.slice(0, -1).split("\n")
    : diff.split("\n");
  const out: string[] = [];
  let bytes = 1;
  let kept = 0;
  let hidden = 0;
  let hunk: { at: number; old: HunkStart; new: HunkStart } | null = null;
  let counts = { old: 0, new: 0 };

  /** Rewrites the header of a hunk that was cut short. */
  function closeHunk() {
    if (
      hunk !== null &&
      (counts.old !== hunk.old.count || counts.new !== hunk.new.count)
    ) {
      out[hunk.at] =
        `@@ -${cutRange(hunk.old, counts.old)} +${cutRange(hunk.new, counts.new)} @@`;
    }
  }

  for (const line of lines) {
    const header = HUNK_HEADER.exec(line);
    const isBody = hunk !== null && header === null;
    const size = Buffer.byteLength(line, "utf8") + 1;
    const fits = kept < maxLines && bytes + size <= maxBytes;
    if (hidden > 0 || (!fits && (isBody || header !== null))) {
      if (isBody) {
        hidden++;
      }
      continue;
    }
    if (header !== null) {
      // A header with no room for one line of its own would be empty.
      if (kept >= maxLines) {
        continue;
      }
      closeHunk();
      const [, oldStart = "1", oldCount = "1", newStart = "1", newCount = "1"] =
        header;
      hunk = {
        at: out.length,
        old: { start: Number(oldStart), count: Number(oldCount) },
        new: { start: Number(newStart), count: Number(newCount) },
      };
      counts = { old: 0, new: 0 };
      out.push(line);
      bytes += size;
      continue;
    }
    out.push(line);
    bytes += size;
    if (isBody) {
      kept++;
      if (!line.startsWith("+")) {
        counts.old++;
      }
      if (!line.startsWith("-")) {
        counts.new++;
      }
    }
  }
  closeHunk();
  return { diff: `${out.join("\n")}\n`, hiddenLines: hidden };
}

/** A range from a header, with fewer lines: its start is already git's. */
function cutRange(from: HunkStart, count: number): string {
  if (from.count === 0) {
    return `${from.start},0`;
  }
  return range(from.start, count);
}

/**
 * As git writes it: a range of one line has no count, and an empty one
 * starts at the line before.
 */
function range(start: number, count: number): string {
  if (count === 0) {
    return `${start - 1},0`;
  }
  return count === 1 ? `${start}` : `${start},${count}`;
}

function countLines(text: string): number {
  if (text === "") {
    return 0;
  }
  const breaks = text.split("\n").length - 1;
  return text.endsWith("\n") ? breaks : breaks + 1;
}
