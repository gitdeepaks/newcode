import { lstat, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { isHiddenFile } from "../sandbox/hidden-files";
import {
  COMMANDS_FOLDER,
  isCommandFile,
  PROJECT_COMMANDS,
} from "./command-places";
import { plainLine } from "./plain-line";
import { isWithin, readTextWithin } from "./read-text";
import { parseTemplate, type TemplatePart } from "./template";

const MAX_FILES = 50;
const MAX_FILE_BYTES = 16 * 1024;
const MAX_FIELDS_BYTES = 4 * 1024;
const MAX_DESCRIPTION_CHARS = 200;
const NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** A slash command from a Command File. Made by `loadCommands` only. */
export type LoadedCommand = {
  /** The file's, without the `/`. */
  name: string;
  /** One plain line. */
  description: string;
  template: readonly TemplatePart[];
  /** Whose it is. A project's needs the user's yes: see `allowCommand`. */
  source: CommandSource;
  /** As the user would name it: `deploy.md`, `.newcode/commands/deploy.md`. */
  path: string;
  /** All of the file, for the user to read. Not safe to show as it is. */
  text: string;
  /** SHA-256 of the file's bytes. */
  digest: string;
};

export type CommandSource = "user" | "project";

/** Why a file isn't used. Its texts are safe to show in the terminal. */
export type FileProblem = {
  /** The file's name, or `commands` when it is about the folder. */
  file: string;
  source: CommandSource;
  /** As the user would name it, as in `LoadedCommand`. */
  path: string;
  kind:
    | "bad_name"
    | "built_in_name"
    | "hidden_by_user"
    | "outside"
    | "not_a_file"
    | "too_large"
    | "too_many"
    | "not_text"
    | "no_frontmatter"
    | "bad_yaml"
    | "bad_field"
    | "empty_prompt"
    | "open_command"
    | "arguments_in_command"
    | "arguments_in_file"
    | "unreadable";
  message: string;
};

type Problem = Pick<FileProblem, "kind" | "message">;

const fieldsSchema = z.strictObject({
  description: z
    .string()
    .transform(plainLine)
    .pipe(z.string().min(1).max(MAX_DESCRIPTION_CHARS)),
});

/** A file that isn't read because of its folder: too many, or outside. */
type UnreadFile = { name: string; problem: FileProblem };

type Loaded = {
  commands: LoadedCommand[];
  problems: FileProblem[];
  /** Listed too, so that a typed name isn't taken for text and sent. */
  unread: UnreadFile[];
};

/**
 * The slash commands from Command Files: the user's, then the project's, each
 * by name. Never throws, and a file that can't be used never costs the others:
 * it is in `problems`. A folder that isn't there holds none.
 *
 * No two have the same name: a built-in's can't be taken, nor the user's by a
 * project. A project's file still needs the user's yes: see `allowCommand`.
 * `unread` has the names of files that weren't looked into, which belong to a
 * problem with their folder.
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
}): Promise<Loaded> {
  const builtIn = new Map(
    builtInNames.map((name): [string, Problem] => [
      name,
      {
        kind: "built_in_name",
        message: `newcode has a /${name} of its own. Give the file another name.`,
      },
    ]),
  );
  const users =
    userDir === null
      ? { commands: [], problems: [], unread: [], names: [] }
      : await loadFolder({ source: "user", base: userDir, taken: builtIn });
  if (workspaceRoot === null) {
    const { names: _names, ...loaded } = users;
    return loaded;
  }
  // Also those of files that can't be used: a name must not change its
  // meaning while the user's file is half written.
  const usersNames = users.names.map((name): [string, Problem] => [
    name,
    {
      kind: "hidden_by_user",
      message: `You have a /${name} of your own, so the project's isn't used.`,
    },
  ]);
  const project = await loadFolder({
    source: "project",
    base: workspaceRoot,
    taken: new Map([...usersNames, ...builtIn]),
  });
  return {
    commands: [...users.commands, ...project.commands],
    problems: [...users.problems, ...project.problems],
    unread: [...users.unread, ...project.unread],
  };
}

async function loadFolder({
  source,
  base,
  taken,
}: {
  source: CommandSource;
  base: string;
  /** Names that a file here can't have, and why. */
  taken: ReadonlyMap<string, Problem>;
}): Promise<Loaded & { names: string[] }> {
  const commands: LoadedCommand[] = [];
  const problems: FileProblem[] = [];
  const folder = path.join(
    base,
    source === "user" ? COMMANDS_FOLDER : PROJECT_COMMANDS,
  );
  const shownPath = (file: string) =>
    source === "user" ? file : `${PROJECT_COMMANDS}/${file}`;
  // The YAML parser's message and field names come from the file too.
  function addProblem(file: string | null, { kind, message }: Problem) {
    const problem: FileProblem = {
      file: plainLine(file ?? COMMANDS_FOLDER),
      source,
      path:
        file !== null
          ? plainLine(shownPath(file))
          : source === "user"
            ? COMMANDS_FOLDER
            : PROJECT_COMMANDS,
      kind,
      message: plainLine(message),
    };
    problems.push(problem);
    return problem;
  }
  const leaveOut = (files: readonly string[], problem: FileProblem) =>
    files.map((file) => ({ name: nameOf(file), problem }));

  const listed = await listFiles(source, base, folder);
  if ("kind" in listed) {
    const problem = addProblem(null, listed);
    const files = await commandFilesIn(folder).catch(() => []);
    return {
      commands,
      problems,
      unread: leaveOut(files, problem),
      names: files.map(nameOf),
    };
  }
  const files = listed.names.slice(0, MAX_FILES);
  const loaded = await Promise.all(
    files.map(async (file) => ({
      file,
      result: await loadFile({
        source,
        root: listed.root,
        folder,
        file,
        shownPath: shownPath(file),
        taken,
      }),
    })),
  );
  for (const { file, result } of loaded) {
    if ("kind" in result) {
      addProblem(file, result);
    } else {
      commands.push(result);
    }
  }
  const rest = listed.names.slice(MAX_FILES);
  const unread =
    rest.length === 0
      ? []
      : leaveOut(
          rest,
          addProblem(null, {
            kind: "too_many",
            message: `It holds more than ${MAX_FILES} files, so the last ${rest.length} by name aren't read.`,
          }),
        );
  return { commands, problems, unread, names: listed.names.map(nameOf) };
}

const commandFilesIn = async (folder: string) =>
  (await readdir(folder)).filter(isCommandFile).sort();

const nameOf = (file: string) => file.slice(0, -".md".length);

/**
 * The names of the files, and the folder that each must really be in. The
 * user's own folder may be a link to anywhere, as people who keep their
 * settings in a repository have it: then its files must be in what it leads
 * to. A project's folder is a stranger's, and gets no such freedom.
 */
async function listFiles(
  source: CommandSource,
  base: string,
  folder: string,
): Promise<{ root: string; names: string[] } | Problem> {
  try {
    const isInside = isWithin(await realpath(base), await realpath(folder));
    if (!isInside && source === "project") {
      return {
        kind: "outside",
        message: "It is a link that leads out of the project.",
      };
    }
    return {
      root: isInside ? base : folder,
      names: await commandFilesIn(folder),
    };
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : null;
    const isMissing = code === "ENOENT" || code === "ENOTDIR";
    if (isMissing && !(await isThere(folder))) {
      return { root: folder, names: [] };
    }
    return {
      kind: "unreadable",
      message:
        code === "ENOENT"
          ? "It is a link to nothing."
          : "The folder can't be read.",
    };
  }
}

/** Also for a link that leads nowhere. */
const isThere = (file: string) =>
  lstat(file).then(
    () => true,
    () => false,
  );

async function loadFile({
  source,
  root,
  folder,
  file,
  shownPath,
  taken,
}: {
  source: CommandSource;
  root: string;
  folder: string;
  file: string;
  shownPath: string;
  taken: ReadonlyMap<string, Problem>;
}): Promise<LoadedCommand | Problem> {
  const name = nameOf(file);
  if (!NAME.test(name)) {
    return {
      kind: "bad_name",
      message:
        "A name starts with a small letter and has only a-z, 0-9 and -, up to 32 in all.",
    };
  }
  const clash = taken.get(name);
  if (clash !== undefined) {
    return clash;
  }

  const read = await readTextWithin({
    root,
    file: path.join(folder, file),
    maxBytes: MAX_FILE_BYTES,
    // A project's link could lead to one: it would be shown, and then sent.
    isPrivate: (realFile) =>
      source === "project" &&
      (isHiddenFile(realFile) || realFile.split(path.sep).includes(".git")),
  });
  if (!read.ok) {
    return describeRead(read.kind, source);
  }

  const parts = splitFile(read.text);
  if (parts === null) {
    return {
      kind: "no_frontmatter",
      message:
        'It has to start with a line "---", then "description: …", then "---".',
    };
  }
  if (Buffer.byteLength(parts.fields) > MAX_FIELDS_BYTES) {
    return {
      kind: "too_large",
      message: "The part between the --- lines is over 4 KB.",
    };
  }
  const fields = readFields(parts.fields);
  if ("kind" in fields) {
    return fields;
  }
  if (parts.template === "") {
    return {
      kind: "empty_prompt",
      message: "There is no text after the second ---.",
    };
  }
  const template = parseTemplate(parts.template);
  if (!template.ok) {
    return { kind: template.kind, message: TEMPLATE_MESSAGES[template.kind] };
  }
  return {
    name,
    description: fields.description,
    template: template.parts,
    source,
    path: shownPath,
    text: read.text,
    digest: read.digest,
  };
}

const TEMPLATE_MESSAGES = {
  open_command:
    "A command, written as !`…`, has to end on the same line. Write \\!` for plain text.",
  arguments_in_command:
    "$ARGUMENTS can't be in a command, !`…`, since what is typed must never run. Ask the agent to run it instead.",
  arguments_in_file:
    "$ARGUMENTS can't name a file after @. Ask the agent to read the file instead.",
};

function describeRead(
  kind: Extract<
    Awaited<ReturnType<typeof readTextWithin>>,
    { ok: false }
  >["kind"],
  source: CommandSource,
): Problem {
  switch (kind) {
    case "outside":
      return {
        kind,
        message: `It is a link that leads out of the ${source === "user" ? "commands folder" : "project"}.`,
      };
    case "not_a_file":
      return { kind, message: "It isn't a file." };
    case "too_large":
      return { kind, message: "It is over 16 KB." };
    case "not_text":
      return { kind, message: "It isn't UTF-8 text." };
    case "not_found":
      return {
        kind: "unreadable",
        message: "It is gone, or a link to nothing.",
      };
    case "private":
      return { kind: "outside", message: "It may hold secrets." };
    case "unreadable":
      return { kind: "unreadable", message: "It can't be read." };
  }
}

/** The fields and the text. Null without fields. */
function splitFile(
  content: string,
): { fields: string; template: string } | null {
  const [first, ...lines] = content
    .replace(/^\uFEFF/, "")
    .replaceAll("\r\n", "\n")
    .split("\n");
  const end = lines.findIndex((line) => line.trimEnd() === "---");
  if (first?.trimEnd() !== "---" || end === -1) {
    return null;
  }
  return {
    fields: lines.slice(0, end).join("\n"),
    template: lines
      .slice(end + 1)
      .join("\n")
      .trim(),
  };
}

function readFields(yaml: string): z.infer<typeof fieldsSchema> | Problem {
  let value: unknown;
  try {
    value = Bun.YAML.parse(yaml);
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    return {
      kind: "bad_yaml",
      message: `The part between the --- lines isn't valid YAML (${said}). A description with ": " in it needs quotes.`,
    };
  }
  // Nothing between the lines.
  const fields = fieldsSchema.safeParse(value ?? {});
  if (fields.success) {
    return fields.data;
  }
  const messages = fields.error.issues.map((issue) => {
    if (issue.code === "unrecognized_keys") {
      return `Unknown field: ${issue.keys.join(", ")}. A command has only a description.`;
    }
    if (issue.path.length === 0) {
      return 'The part between the --- lines has to be fields, such as "description: …".';
    }
    return isMissing(value)
      ? "The description is missing."
      : `The description has to be text, of 1 to ${MAX_DESCRIPTION_CHARS} characters.`;
  });
  return { kind: "bad_field", message: messages.join(" ") };
}

const isMissing = (fields: unknown) =>
  fields === null || (typeof fields === "object" && !("description" in fields));
