/**
 * read_file gives the model each line after its number and a tab. The numbers
 * are never part of a file, but models copy them into edits now and then, so
 * the editing code takes them off here.
 */
const NUMBERED = /^ *(\d+)\t/;

/** The lines as the model reads them; `first` is the number of the first. */
export function numberLines(lines: readonly string[], first: number): string {
  return lines.map((line, index) => `${first + index}\t${line}`).join("\n");
}

function withoutNumber(line: string): string {
  return line.replace(NUMBERED, "");
}

/** Whether every line starts with a number, each one more than the last. */
function areAllNumbered(lines: readonly string[]): boolean {
  const body = lines.at(-1) === "" ? lines.slice(0, -1) : lines;
  // A blank line's tab is easily dropped.
  const numbers = body.map((line) =>
    /^ *\d+$/.test(line) ? Number(line) : Number(NUMBERED.exec(line)?.[1]),
  );
  const [first] = numbers;
  return (
    first !== undefined &&
    body.some((line) => NUMBERED.test(line)) &&
    numbers.every((number, index) => number === first + index)
  );
}

type Replacement = { oldLines: string[]; newLines: string[] };

/**
 * A replacement whose old lines were copied with their numbers, without them;
 * null if they weren't. Only for old lines that aren't in the file as given:
 * a file's own lines can start with numbers too.
 */
export function withoutCopiedNumbers({
  oldLines,
  newLines,
}: Replacement): Replacement | null {
  if (!areAllNumbered(oldLines)) {
    return null;
  }
  const blank = new Set(oldLines.filter((line) => !NUMBERED.test(line)));
  const plain = (line: string) => (blank.has(line) ? "" : withoutNumber(line));
  return { oldLines: oldLines.map(plain), newLines: newLines.map(plain) };
}

/**
 * New lines without numbers that only they have: one of them is a line of the
 * file, after a number that it doesn't have there.
 */
export function withoutStrayNumbers(
  { oldLines, newLines }: Replacement,
  fileLines: readonly string[],
): string[] {
  return !oldLines.some((line) => NUMBERED.test(line)) &&
    hasNumberedCopy(newLines, fileLines)
    ? newLines.map(withoutNumber)
    : newLines;
}

/** Whether a whole new file was written with read_file's line numbers. */
export function hasLineNumbers(content: string, before: string | null) {
  const lines = content.split("\n");
  const fileLines = before?.split("\n") ?? [];
  if (hasNumberedCopy(lines, fileLines)) {
    return true;
  }
  const isLikeBefore = fileLines.some((line) => NUMBERED.test(line));
  return !isLikeBefore && lines.length > 1 && areAllNumbered(lines);
}

function hasNumberedCopy(
  lines: readonly string[],
  fileLines: readonly string[],
): boolean {
  const numbered = lines.filter((line) => NUMBERED.test(line));
  if (numbered.length === 0) {
    return false;
  }
  const inFile = new Set(fileLines);
  return (
    !numbered.some((line) => inFile.has(line)) &&
    numbered
      .map(withoutNumber)
      .some((line) => line.trim() !== "" && inFile.has(line))
  );
}
