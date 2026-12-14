/**
 * A script on one line. Characters that could hide or reorder part of it are
 * spelled out: the user has to decide about all of it.
 */
export function oneLine(script: string, maxChars = 400): string {
  const line = script
    .replace(/\s+/g, " ")
    .trim()
    .replace(
      /\p{C}/gu,
      (char) => `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`,
    );
  const more = line.length - maxChars;
  return more > 0
    ? `${line.slice(0, maxChars)}… (${more} more characters)`
    : line;
}
