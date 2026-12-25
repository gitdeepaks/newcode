import type { ReadFileOutput } from "./specs";

// Tight defaults to keep multi-step loops inside the 30k ITPM budget. Model
// can request more via offset/limit when it actually needs the rest.
const READ_DEFAULT_LIMIT = 120;
export const READ_MAX_CHARS = 6 * 1024;

/** The part of a file that one read gives: what is asked, up to the limits. */
export function readPage(
  raw: string,
  {
    offset = 0,
    limit = READ_DEFAULT_LIMIT,
  }: { offset?: number | undefined; limit?: number | undefined } = {},
): ReadFileOutput {
  const lines = raw.split("\n");
  const totalLines = lines.length;
  const asked = lines.slice(offset, offset + limit);
  const shown: string[] = [];
  let size = 0;
  for (const line of asked) {
    size += line.length + 1;
    if (size > READ_MAX_CHARS + 1) break;
    shown.push(line);
  }
  // Between lines, unless the first alone is too long.
  const [first] = asked;
  const lineCut = shown.length === 0 && first !== undefined;
  if (lineCut) {
    shown.push(first.slice(0, READ_MAX_CHARS));
  }

  return {
    content: shown.join("\n"),
    totalLines,
    truncated: lineCut || offset > 0 || offset + shown.length < totalLines,
    startLine: offset + 1,
    ...(lineCut ? { lineCut } : {}),
  };
}
