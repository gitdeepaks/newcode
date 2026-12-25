import type { Result } from "./edit-engine";

/**
 * read_file gives the model each line after its number and a tab. The numbers
 * are never part of a file, but models copy them into edits now and then.
 */
const NUMBERED = /^ *(\d+)\t/;
/** A blank line's tab is easily dropped. */
const NUMBER_ALONE = /^ *(\d+)$/;

const isNumbered = (line: string) => NUMBERED.test(line);

/** The lines as the model reads them; `first` is the number of the first. */
export function numberLines(lines: readonly string[], first: number): string {
  return lines.map((line, index) => `${first + index}\t${line}`).join("\n");
}

type Replacement = { oldLines: string[]; newLines: string[] };

/**
 * A replacement without the line numbers it was copied with. Old lines with
 * numbers that the file doesn't have show that it was. Numbers in the new
 * lines alone could also be meant, so that is an error, not a guess. A file
 * whose own lines start with numbers keeps them.
 */
export function withoutLineNumbers(
  { oldLines, newLines }: Replacement,
  fileLines: readonly string[],
): Result<Replacement, "line numbers"> {
  const plain = isCopy(oldLines, fileLines)
    ? {
        oldLines: withoutNumbers(oldLines, fileLines),
        newLines: withoutNumbers(newLines, fileLines),
      }
    : { oldLines, newLines };
  return plain.newLines.some(isNumbered) && !fileLines.some(isNumbered)
    ? { ok: false, error: "line numbers" }
    : { ok: true, value: plain };
}

/** Whether a file's whole new content came with line numbers. */
export function hasLineNumbers(
  content: string,
  before: string | null,
): boolean {
  const lines = content.replace(/\n$/, "").split("\n");
  return before === null
    ? lines.length > 1 && areNumberedInOrder(lines)
    : lines.some(isNumbered) && !before.split("\n").some(isNumbered);
}

function isCopy(
  lines: readonly string[],
  fileLines: readonly string[],
): boolean {
  const numbered = lines.find(isNumbered);
  return (
    numbered !== undefined &&
    areNumberedInOrder(lines.at(-1) === "" ? lines.slice(0, -1) : lines) &&
    !fileLines.some((line) => line.startsWith(numbered))
  );
}

function areNumberedInOrder(lines: readonly string[]): boolean {
  const [first] = lines;
  const start = first === undefined ? null : numberOf(first);
  return (
    start !== null &&
    lines.some(isNumbered) &&
    lines.every((line, index) => numberOf(line) === start + index)
  );
}

function numberOf(line: string): number | null {
  const found = NUMBERED.exec(line) ?? NUMBER_ALONE.exec(line);
  return found === null ? null : Number(found[1]);
}

function withoutNumbers(
  lines: readonly string[],
  fileLines: readonly string[],
): string[] {
  const fileHasNumbers = fileLines.some(isNumbered);
  return lines.map((line, index) => {
    if (isNumbered(line)) {
      const plain = line.replace(NUMBERED, "");
      // In such a file, a line with one number has only its own.
      return fileHasNumbers && !isNumbered(plain) ? line : plain;
    }
    const number = NUMBER_ALONE.test(line) ? numberOf(line) : null;
    const isNextTo = (offset: number) => {
      const neighbour = lines[index + offset];
      return (
        number !== null &&
        neighbour !== undefined &&
        numberOf(neighbour) === number + offset
      );
    };
    return isNextTo(-1) || isNextTo(1) ? "" : line;
  });
}
