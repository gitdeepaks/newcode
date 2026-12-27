/** What a Command File's text is made of. */
export type TemplatePart =
  | { kind: "text"; text: string }
  | { kind: "arguments" }
  | { kind: "file"; path: string };

export type ParsedTemplate =
  | { ok: true; parts: TemplatePart[] }
  | { ok: false; kind: "commands_not_supported" | "arguments_in_file" };

const ARGUMENTS = /\$ARGUMENTS(?![A-Za-z0-9_])/;
const TOKEN = new RegExp(
  [
    String.raw`\\(?<literal>[!@$])`,
    `(?<arguments>${ARGUMENTS.source})`,
    "(?<command>!`)",
    // Not after a letter or a quote: an address, or the name of a package.
    "(?<=^|[\\s([{])@(?<file>[^\\s`\"'<>]+)",
  ].join("|"),
  "g",
);

/**
 * Splits a template, once. What is filled in later is never read again, so an
 * argument that looks like one of these stays text (ADR-0020).
 */
export function parseTemplate(template: string): ParsedTemplate {
  const parts: TemplatePart[] = [];
  let text = "";
  let end = 0;

  function add(part: TemplatePart) {
    if (text !== "") {
      parts.push({ kind: "text", text });
      text = "";
    }
    parts.push(part);
  }

  for (const match of template.matchAll(TOKEN)) {
    text += template.slice(end, match.index);
    end = match.index + match[0].length;
    const { literal, command, file } = match.groups ?? {};
    if (literal !== undefined) {
      text += literal;
    } else if (command !== undefined) {
      return { ok: false, kind: "commands_not_supported" };
    } else if (file === undefined) {
      add({ kind: "arguments" });
    } else if (ARGUMENTS.test(file)) {
      return { ok: false, kind: "arguments_in_file" };
    } else {
      const path = withoutPunctuation(file);
      // `@reviewer` is a name, not a file.
      if (/[./]/.test(path)) {
        add({ kind: "file", path });
        text = file.slice(path.length);
      } else {
        text += match[0];
      }
    }
  }
  text += template.slice(end);
  if (text !== "") {
    parts.push({ kind: "text", text });
  }
  return { ok: true, parts };
}

const OPENING: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** Without what belongs to the sentence: `(see @src/a.ts).` */
function withoutPunctuation(file: string): string {
  let path = file;
  for (;;) {
    const last = path.at(-1);
    if (last === undefined) {
      return path;
    }
    const opening = OPENING[last];
    const isSentence =
      opening === undefined
        ? ".,;:!?".includes(last)
        : count(path, last) > count(path, opening);
    if (!isSentence) {
      return path;
    }
    path = path.slice(0, -1);
  }
}

const count = (text: string, char: string) => text.split(char).length - 1;
