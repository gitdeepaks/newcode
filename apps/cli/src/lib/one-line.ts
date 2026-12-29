/**
 * What isn't seen, or reorders what is. Some look like a space, but are
 * letters. A variation selector after an emoji is how most of them are typed;
 * anywhere else it can carry a message that only a model reads.
 */
const HIDDEN =
  /(?! )(?!(?<=\p{Extended_Pictographic})\ufe0f)[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** One line of text in which nothing is hidden: `\u{200b}`. */
export const spellOut = (line: string): string =>
  line.replace(
    HIDDEN,
    (char) => `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`,
  );

/** How many characters of a text `spellOut` would spell out. */
export const countHidden = (text: string): number =>
  text.replace(/[\n\t]/g, "").match(HIDDEN)?.length ?? 0;

/**
 * A script on one line. Characters that could hide or reorder part of it are
 * spelled out, and a new line is shown as one, since what follows it isn't
 * part of a comment before it: the user has to decide about all of it.
 */
export function oneLine(script: string, maxChars = 400): string {
  const line = spellOut(
    script
      .trim()
      .replace(/[ \t]*\n[ \t\n]*/g, " ⏎ ")
      .replace(/[ \t]+/g, " "),
  );
  const more = line.length - maxChars;
  return more > 0
    ? `${line.slice(0, maxChars)}… (${more} more characters)`
    : line;
}
