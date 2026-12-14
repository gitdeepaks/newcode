/**
 * A script on one line. Characters that could hide or reorder part of it are
 * spelled out, and a new line is shown as one, since what follows it isn't
 * part of a comment before it: the user has to decide about all of it.
 */
export function oneLine(script: string, maxChars = 400): string {
  const line = script
    .trim()
    .replace(/[ \t]*\n[ \t\n]*/g, " ⏎ ")
    .replace(/[ \t]+/g, " ")
    .replace(
      // The last ones look like a space, but are letters.
      /(?! )[\p{C}\p{Z}\u115f\u1160\u2800\u3164\uffa0]/gu,
      (char) => `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`,
    );
  const more = line.length - maxChars;
  return more > 0
    ? `${line.slice(0, maxChars)}… (${more} more characters)`
    : line;
}
