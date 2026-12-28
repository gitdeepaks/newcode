import { resolveRenderLib } from "@opentui/core";

/**
 * How many columns a text can take. OpenTUI has two ways to count, by what
 * the terminal can do, and counts some symbols as wider than Bun does. This
 * is the most of the three: what is counted too narrow is drawn past the end
 * of its line, where nobody sees it.
 */
export function textWidth(text: string): number {
  if (/^[ -~]*$/.test(text)) {
    return text.length;
  }
  return Math.max(
    Bun.stringWidth(text),
    drawnWidth(text, "unicode"),
    drawnWidth(text, "wcwidth"),
  );
}

function drawnWidth(text: string, method: "unicode" | "wcwidth"): number {
  const lib = resolveRenderLib();
  const encoded = lib.encodeUnicode(text, method);
  if (encoded === null) {
    return 0;
  }
  const width = encoded.data.reduce((sum, char) => sum + char.width, 0);
  lib.freeUnicode(encoded);
  return width;
}
