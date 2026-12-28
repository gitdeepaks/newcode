/**
 * What a terminal takes as data and doesn't draw: titles, the clipboard,
 * images. `Bun.stripANSI` leaves some of it in Bun 1.3.3.
 */
const TERMINAL_STRING =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it removes.
  /(?:\u001b[PX\]^_]|[\u0090\u0098\u009d-\u009f])[^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)?/g;
/** Everything that isn't seen, or that reorders what is. */
const UNSEEN = /[\p{C}\u115f\u1160\u2800\u3164\uffa0]/gu;

/**
 * A file's text as one plain line, for the terminal: without escape sequences,
 * control characters and marks that hide or reorder text. For names and
 * descriptions; what the user has to judge in full is spelled out instead.
 */
export function plainLine(text: string): string {
  return Bun.stripANSI(text.replace(TERMINAL_STRING, ""))
    .replace(/\s+/gu, " ")
    .replace(UNSEEN, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** All but the tab and the end of a line. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it removes.
export const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/**
 * What a command printed, without what only a terminal understands. Lines and
 * tabs stay. For text that goes to the model and is shown to the user.
 */
export const plainText = (text: string): string =>
  Bun.stripANSI(text.replace(TERMINAL_STRING, "")).replace(
    CONTROL_CHARACTERS,
    "",
  );
