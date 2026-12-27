import { homedir } from "node:os";
import path from "node:path";
import { isHiddenAtHome, isHiddenFile } from "../sandbox/hidden-files";
import { plainLine } from "./plain-line";
import { type ReadTextResult, readTextWithin } from "./read-text";
import type { TrustedCommand } from "./trust";

const MAX_FILE_CHARS = 24_000;
const MAX_MESSAGE_CHARS = 48_000;
/** A character takes up to three bytes for each unit of its length. */
const MAX_FILE_BYTES = MAX_FILE_CHARS * 3;

/** Why a command can't be sent. Nothing was; `message` is for the user. */
export type RenderError = {
  kind:
    | "file_not_found"
    | "file_outside"
    | "file_secret"
    | "file_not_text"
    | "file_too_large"
    | "file_unreadable"
    | "too_long"
    | "empty";
  message: string;
};

export type RenderResult =
  | { ok: true; text: string }
  | { ok: false; error: RenderError };

/**
 * The message that a Command File stands for. Arguments and the content of
 * files go in as they are, and nothing in them is read as part of the
 * template. Never throws.
 *
 * `@file` is stricter than `read_file`, since nobody looks at it before it is
 * sent: not what the Sandbox hides, nor through a link out of the Workspace.
 */
export async function renderCommand(
  command: TrustedCommand,
  /** All that was typed after the name, as it was typed. */
  args: string,
  context: {
    workspaceRoot: string;
    /** newcode's own settings and records, which are never sent. */
    ownDirs: readonly string[];
    home?: string;
  },
): Promise<RenderResult> {
  let text = "";
  for (const part of command.template) {
    switch (part.kind) {
      case "text":
        text += part.text;
        break;
      case "arguments":
        text += args;
        break;
      case "file": {
        const file = await readFile(part.path, context);
        if (!file.ok) {
          return file;
        }
        text += `<file path="${part.path}">\n${file.text.replace(/\n$/, "")}\n</file>`;
      }
    }
    // Here too, so that a long list of files isn't read to its end.
    if (text.length > MAX_MESSAGE_CHARS) {
      return tooLong();
    }
  }
  // They would be lost without a word.
  if (!command.template.some(({ kind }) => kind === "arguments")) {
    text += `\n\n${args}`;
  }
  text = text.trim();
  if (text.length > MAX_MESSAGE_CHARS) {
    return tooLong();
  }
  return text === ""
    ? failed("empty", "There is nothing to send without arguments.")
    : { ok: true, text };
}

async function readFile(
  name: string,
  {
    workspaceRoot,
    ownDirs,
    home = homedir(),
  }: { workspaceRoot: string; ownDirs: readonly string[]; home?: string },
): Promise<RenderResult> {
  const read = await readTextWithin({
    root: workspaceRoot,
    file: path.resolve(workspaceRoot, name),
    maxBytes: MAX_FILE_BYTES,
    isPrivate: (realFile) =>
      realFile.split(path.sep).includes(".git") ||
      // A link called `.env` is one, whatever it leads to.
      isHiddenFile(name) ||
      isHiddenFile(realFile) ||
      isHiddenAtHome(realFile, { home, ownDirs }),
  });
  if (read.ok && read.text.length > MAX_FILE_CHARS) {
    return describe(name, "too_large");
  }
  return read.ok ? { ok: true, text: read.text } : describe(name, read.kind);
}

function describe(
  name: string,
  kind: Extract<ReadTextResult, { ok: false }>["kind"],
): RenderResult {
  const file = `@${plainLine(name)}`;
  switch (kind) {
    case "not_found":
      return failed(
        "file_not_found",
        `${file} isn't in this project. If it isn't meant as a file, write \\@ in the command.`,
      );
    case "outside":
      return failed("file_outside", `${file} is outside this project.`);
    case "private":
      return failed(
        "file_secret",
        `${file} may hold secrets, so newcode doesn't send it.`,
      );
    case "not_a_file":
      return failed("file_not_text", `${file} isn't a file.`);
    case "not_text":
      return failed("file_not_text", `${file} isn't a text file.`);
    case "too_large":
      return failed(
        "file_too_large",
        `${file} is over 24,000 characters. Ask the agent to read the part it needs.`,
      );
    case "unreadable":
      return failed("file_unreadable", `${file} can't be read.`);
  }
}

const tooLong = () =>
  failed("too_long", "The message would be over 48,000 characters.");

const failed = (kind: RenderError["kind"], message: string): RenderResult => ({
  ok: false,
  error: { kind, message },
});
