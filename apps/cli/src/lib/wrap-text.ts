import { textWidth } from "./text-width";

const graphemes = new Intl.Segmenter();

/**
 * Breaks one line into lines of at most `width` columns, at a space where
 * there is one. For text that must be seen in full, where the layout would
 * draw lines over each other if there is no room for all of them.
 */
export function wrapText(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  let columns = 0;
  for (const { segment } of graphemes.segment(text)) {
    const size = textWidth(segment);
    if (columns + size > width && line !== "") {
      const space = line.lastIndexOf(" ");
      // A space early in the line would leave most of it empty.
      const end = segment !== " " && space > line.length / 2 ? space + 1 : null;
      lines.push(end === null ? line : line.slice(0, end));
      line = end === null ? "" : line.slice(end);
      columns = textWidth(line);
    }
    line += segment;
    columns += size;
  }
  return line === "" ? lines : [...lines, line];
}
