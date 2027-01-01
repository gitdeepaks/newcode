import { homedir } from "node:os";
import path from "node:path";
import { PermissionDeniedError } from "../permissions/permissions";
import { isHiddenFile } from "../sandbox/hidden-files";
import { isHiddenAtHome } from "../sandbox/secret-files";
import type { ToolCallWatch } from "../tools/definition";
import { bashOutput } from "../tools/specs";
import { plainLine, plainText } from "./plain-line";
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
    /** It has commands, and the agent has no `bash`. */
    | "bash_not_allowed"
    /** The user, a rule or newcode said no to a command. */
    | "refused"
    | "timed_out"
    /** The user stopped it. */
    | "stopped"
    /** Something kept a command from starting. */
    | "not_run"
    | "too_long"
    | "empty";
  message: string;
  /** Whether a command has run. `/undo` takes back what it changed. */
  hasRun: boolean;
};

export type RenderResult =
  | { ok: true; text: string }
  | { ok: false; error: RenderError };

/**
 * The message that a Command File stands for. Arguments, the content of files
 * and the output of commands go in as text, and nothing in them is read as
 * part of the template. Never throws.
 *
 * Files are read first, then the commands run one after the other. One that
 * fails goes in with its exit code; one that is refused, stopped or too slow
 * ends it. Open the Turn before, so that `/undo` covers what they change.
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
    /** What runs `` !`…` ``. Null where the selected agent has no `bash`. */
    commands: CommandRunner | null;
  },
): Promise<RenderResult> {
  const { template } = command.file;
  const runner = context.commands;
  if (runner === null && runsCommands(command)) {
    return failed(
      "bash_not_allowed",
      "It runs commands, which plan mode doesn't allow. Switch to build mode with Tab.",
    );
  }
  const pieces: string[] = [];
  let length = 0;
  /** Puts a text in the place of a part. False if it is too much. */
  function put(index: number, text: string): boolean {
    pieces[index] = text;
    length += text.length;
    return length <= MAX_MESSAGE_CHARS;
  }

  for (const [index, part] of template.entries()) {
    let text = "";
    if (part.kind === "text") {
      text = part.text;
    } else if (part.kind === "arguments") {
      text = args;
    } else if (part.kind === "file") {
      const file = await readFile(part.path, context);
      if (!file.ok) {
        return file;
      }
      text = `<file path="${part.path}">\n${file.text.replace(/\n$/, "")}\n</file>`;
    }
    // Here too, so that a long list of files isn't read to its end.
    if (!put(index, text)) {
      return tooLong(false);
    }
  }
  // They would be lost without a word.
  if (
    !template.some(({ kind }) => kind === "arguments") &&
    !put(template.length, `\n\n${args}`)
  ) {
    return tooLong(false);
  }

  let hasRun = false;
  for (const [index, part] of template.entries()) {
    if (part.kind !== "command" || runner === null) {
      continue;
    }
    const ran = await runCommand(part.command, runner, hasRun);
    if (!ran.ok) {
      return ran;
    }
    hasRun = true;
    if (!put(index, ran.text)) {
      return tooLong(true);
    }
  }
  const text = pieces.join("").trim();
  return text === ""
    ? failed("empty", "There is nothing to send without arguments.")
    : { ok: true, text };
}

export type CommandRunner = {
  /** From `createGuardedRunTool`, and nothing else. */
  runTool: (
    name: string,
    input: unknown,
    watch?: ToolCallWatch,
  ) => Promise<unknown>;
  signal: AbortSignal;
  /** Told of each before it runs. */
  onCommand?: (command: string) => void;
};

/** Whether rendering it runs something. */
export const runsCommands = ({ file }: TrustedCommand): boolean =>
  file.template.some(({ kind }) => kind === "command");

async function runCommand(
  command: string,
  { runTool, signal, onCommand }: CommandRunner,
  /** Whether one ran before it. */
  hasRun: boolean,
): Promise<RenderResult> {
  const name = `\`${plainLine(command)}\``;
  if (signal.aborted) {
    return failed("stopped", "You stopped it.", hasRun);
  }
  onCommand?.(command);
  let output: unknown;
  try {
    output = await runTool("bash", { command }, { signal });
  } catch (error) {
    if (signal.aborted) {
      return failed("stopped", "You stopped it.", hasRun);
    }
    if (error instanceof PermissionDeniedError) {
      return failed("refused", plainLine(error.forUser), hasRun);
    }
    const why = error instanceof Error ? error.message : String(error);
    return failed(
      "not_run",
      `${name} could not run: ${plainLine(why)}`,
      hasRun,
    );
  }
  const ran = bashOutput.safeParse(output);
  if (!ran.success) {
    return failed("not_run", `${name} gave no output newcode can read.`, true);
  }
  const { stdout, stderr, exitCode, timedOut, stopped } = ran.data;
  if (stopped === true || signal.aborted) {
    return failed("stopped", `You stopped ${name}.`, true);
  }
  if (timedOut) {
    return failed("timed_out", `${name} took too long.`, true);
  }
  const printed = [stdout, stderr]
    .map((text) => plainText(text).replace(/\n$/, ""))
    .filter((text) => text !== "")
    .join("\n");
  return {
    ok: true,
    text: `<command_output command="${command.replaceAll('"', "&quot;")}" exit_code="${exitCode}">\n${printed === "" ? "(no output)" : printed}\n</command_output>`,
  };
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

const tooLong = (hasRun: boolean) =>
  failed("too_long", "The message would be over 48,000 characters.", hasRun);

const failed = (
  kind: RenderError["kind"],
  message: string,
  hasRun = false,
): Extract<RenderResult, { ok: false }> => ({
  ok: false,
  error: { kind, message, hasRun },
});
