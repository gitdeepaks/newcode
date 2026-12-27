import { lstat, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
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
};

/** Why a file isn't used. Its texts are safe to show in the terminal. */
export type FileProblem = {
  /** The file's name, or `commands` when it is about the folder. */
  file: string;
  kind:
    | "bad_name"
    | "built_in_name"
    | "outside"
    | "not_a_file"
    | "too_large"
    | "too_many"
    | "not_text"
    | "no_frontmatter"
    | "bad_yaml"
    | "bad_field"
    | "empty_prompt"
    | "commands_not_supported"
    | "arguments_in_file"
    | "unreadable";
  message: string;
};

type Problem = Omit<FileProblem, "file">;

const fieldsSchema = z.strictObject({
  description: z
    .string()
    .transform(plainLine)
    .pipe(z.string().min(1).max(MAX_DESCRIPTION_CHARS)),
});

const FOLDER = "commands";

/**
 * The slash commands in the user's `commands` folder, by name. Never throws,
 * and a file that can't be used never costs the others: it is in `problems`.
 * A folder that isn't there holds none.
 */
export async function loadCommands({
  userDir,
  builtInNames,
}: {
  /** The user's `~/.config/newcode`; null reads none. */
  userDir: string | null;
  /** Names a file can't take, without the `/`. */
  builtInNames: readonly string[];
}): Promise<{ commands: LoadedCommand[]; problems: FileProblem[] }> {
  const commands: LoadedCommand[] = [];
  const problems: FileProblem[] = [];
  if (userDir === null) {
    return { commands, problems };
  }

  const folder = path.join(userDir, FOLDER);
  const listed = await listFiles(userDir, folder);
  if ("kind" in listed) {
    return { commands, problems: [toShow(FOLDER, listed)] };
  }
  const { root, names } = listed;
  const files = names.slice(0, MAX_FILES);
  const loaded = await Promise.all(
    files.map((file) => loadFile({ root, folder, file, builtInNames })),
  );
  for (const [index, result] of loaded.entries()) {
    if ("kind" in result) {
      problems.push(toShow(files[index] ?? FOLDER, result));
    } else {
      commands.push(result);
    }
  }
  if (names.length > MAX_FILES) {
    problems.push({
      file: FOLDER,
      kind: "too_many",
      message: `It holds more than ${MAX_FILES} files, so the last ${names.length - MAX_FILES} by name aren't read.`,
    });
  }
  return { commands, problems };
}

/** The YAML parser's message and field names come from the file too. */
const toShow = (file: string, { kind, message }: Problem): FileProblem => ({
  file: plainLine(file),
  kind,
  message: plainLine(message),
});

/**
 * The names of the files, and the folder that each must really be in. The
 * user's own folder may be a link to anywhere, as people who keep their
 * settings in a repository have it: then its files must be in what it leads
 * to. A project's folder is a stranger's, and gets no such freedom.
 */
async function listFiles(
  userDir: string,
  folder: string,
): Promise<{ root: string; names: string[] } | Problem> {
  try {
    const isInside = isWithin(await realpath(userDir), await realpath(folder));
    const names = (await readdir(folder))
      .filter((name) => name.endsWith(".md") && !name.startsWith("."))
      .sort();
    return { root: isInside ? userDir : folder, names };
  } catch (error) {
    const isMissing =
      error instanceof Error && "code" in error && error.code === "ENOENT";
    if (isMissing && !(await isThere(folder))) {
      return { root: folder, names: [] };
    }
    return {
      kind: "unreadable",
      message: isMissing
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
  root,
  folder,
  file,
  builtInNames,
}: {
  root: string;
  folder: string;
  file: string;
  builtInNames: readonly string[];
}): Promise<LoadedCommand | Problem> {
  const name = file.slice(0, -".md".length);
  if (!NAME.test(name)) {
    return {
      kind: "bad_name",
      message:
        "A name starts with a small letter and has only a-z, 0-9 and -, up to 32 in all.",
    };
  }
  if (builtInNames.includes(name)) {
    return {
      kind: "built_in_name",
      message: `newcode has a /${name} of its own. Give the file another name.`,
    };
  }

  const read = await readTextWithin({
    root,
    file: path.join(folder, file),
    maxBytes: MAX_FILE_BYTES,
  });
  if (!read.ok) {
    return describeRead(read.kind);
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
  return { name, description: fields.description, template: template.parts };
}

const TEMPLATE_MESSAGES = {
  commands_not_supported:
    "It runs a command with !`…`, which newcode doesn't support yet. Ask the agent to run it instead, or write \\!` for plain text.",
  arguments_in_file:
    "$ARGUMENTS can't name a file after @. Ask the agent to read the file instead.",
};

function describeRead(
  kind: Extract<
    Awaited<ReturnType<typeof readTextWithin>>,
    { ok: false }
  >["kind"],
): Problem {
  switch (kind) {
    case "outside":
      return {
        kind,
        message: "It is a link that leads out of the commands folder.",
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
