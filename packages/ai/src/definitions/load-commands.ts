import { z } from "zod";
import { MAX_DESCRIPTION_CHARS } from "./agent-definition";
import {
  type DefinitionFile,
  type FileProblem,
  type FileSource,
  loadDefinitionFiles,
  type Problem,
  type UnreadFile,
} from "./definition-files";
import { DEFINITION_NAME } from "./definition-name";
import { plainLine } from "./plain-line";
import { parseTemplate, type TemplatePart } from "./template";

/** A slash command from a Command File. Made by `loadCommands` only. */
export type LoadedCommand = {
  /** The file's, without the `/`. */
  name: string;
  /** One plain line. */
  description: string;
  /** The agent it is for, which it selects first. Null for the selected one. */
  agent: string | null;
  template: readonly TemplatePart[];
  /** Whose it is. A project's needs the user's yes: see `allowCommand`. */
  source: FileSource;
  /** As the user would name it: `deploy.md`, `.newcode/commands/deploy.md`. */
  path: string;
  /** All of the file, for the user to read. Not safe to show as it is. */
  text: string;
  /** SHA-256 of the file's bytes. */
  digest: string;
};

const fieldsSchema = z.strictObject({
  description: z
    .string()
    .transform(plainLine)
    .pipe(z.string().min(1).max(MAX_DESCRIPTION_CHARS)),
  agent: z.string().regex(DEFINITION_NAME).nullable().default(null),
});

/**
 * The slash commands from Command Files: the user's, then the project's, each
 * by name. Never throws, and a file that can't be used never costs the others:
 * it is in `problems`.
 *
 * No two have the same name: a built-in's can't be taken, nor the user's by a
 * project. A project's file still needs the user's yes: see `allowCommand`.
 */
export async function loadCommands({
  userDir,
  workspaceRoot,
  builtInNames,
}: {
  /** The user's `~/.config/newcode`; null reads none. */
  userDir: string | null;
  /** Its `.newcode/commands` is read; null reads none. */
  workspaceRoot: string | null;
  /** Names a file can't take, without the `/`. */
  builtInNames: readonly string[];
}): Promise<{
  commands: LoadedCommand[];
  problems: FileProblem[];
  /** Listed too, so that a typed name isn't taken for text and sent. */
  unread: UnreadFile[];
}> {
  const { items, problems, unread } = await loadDefinitionFiles({
    kind: "commands",
    userDir,
    workspaceRoot,
    builtIn: new Map(
      builtInNames.map((name) => [
        name,
        `newcode has a /${name} of its own. Give the file another name.`,
      ]),
    ),
    hiddenByUser: (name) =>
      `You have a /${name} of your own, so the project's isn't used.`,
    parse: toCommand,
  });
  return { commands: items, problems, unread };
}

function toCommand({
  fields,
  body,
  ...file
}: DefinitionFile): LoadedCommand | Problem {
  const parsed = fieldsSchema.safeParse(fields);
  if (!parsed.success) {
    return badFields(fields, parsed.error);
  }
  const template = parseTemplate(body);
  return template.ok
    ? { ...file, ...parsed.data, template: template.parts }
    : { kind: template.kind, message: TEMPLATE_MESSAGES[template.kind] };
}

const TEMPLATE_MESSAGES = {
  open_command:
    "A command, written as !`…`, has to end on the same line. Write \\!` for plain text.",
  arguments_in_command:
    "$ARGUMENTS can't be in a command, !`…`, since what is typed must never run. Ask the agent to run it instead.",
  arguments_in_file:
    "$ARGUMENTS can't name a file after @. Ask the agent to read the file instead.",
};

function badFields(fields: unknown, error: z.ZodError): Problem {
  const messages = error.issues.map((issue) => {
    if (issue.code === "unrecognized_keys") {
      return `Unknown field: ${issue.keys.join(", ")}. A command has only a description and an agent.`;
    }
    if (issue.path.length === 0) {
      return 'The part between the --- lines has to be fields, such as "description: …".';
    }
    if (issue.path[0] === "agent") {
      return "`agent` has to be the name of one agent.";
    }
    return isMissing(fields)
      ? "The description is missing."
      : `The description has to be text, of 1 to ${MAX_DESCRIPTION_CHARS} characters.`;
  });
  return { kind: "bad_field", message: messages.join(" ") };
}

const isMissing = (fields: unknown) =>
  fields === null || (typeof fields === "object" && !("description" in fields));
