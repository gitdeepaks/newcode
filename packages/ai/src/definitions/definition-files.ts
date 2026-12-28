import { lstat, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { isHiddenFile } from "../sandbox/hidden-files";
import { DEFINITION_NAME } from "./definition-name";
import {
  type DefinitionKind,
  isDefinitionFile,
  projectFolder,
} from "./definition-places";
import { plainLine } from "./plain-line";
import { isWithin, readTextWithin } from "./read-text";

const MAX_FILES = 50;
const MAX_FILE_BYTES = 16 * 1024;
const MAX_FIELDS_BYTES = 4 * 1024;

export type FileSource = "user" | "project";

/** Why a file isn't used. Its texts are safe to show in the terminal. */
export type FileProblem = {
  /** The file's name, or the folder's when it is about that. */
  file: string;
  source: FileSource;
  /** As the user would name it: `deploy.md`, `.newcode/commands/deploy.md`. */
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
    | "unknown_tool"
    | "unknown_model"
    | "empty_prompt"
    | "open_command"
    | "arguments_in_command"
    | "arguments_in_file"
    | "unreadable";
  message: string;
};
export type Problem = Pick<FileProblem, "kind" | "message">;

/** A file whose name and form are right. What it says is still to be read. */
export type DefinitionFile = {
  /** The file's, without `.md`. */
  name: string;
  source: FileSource;
  /** As in `FileProblem`. */
  path: string;
  /** All of it, for the user to read. Not safe to show as it is. */
  text: string;
  /** SHA-256 of its bytes. */
  digest: string;
  /** What its fields say, as YAML has it. */
  fields: unknown;
  /** What comes after the fields. */
  body: string;
};

/** A file that isn't read because of its folder: too many, or outside. */
export type UnreadFile = { name: string; problem: FileProblem };

type Loaded<T> = {
  items: T[];
  problems: FileProblem[];
  /** Listed too, so that a typed name isn't taken for text and sent. */
  unread: UnreadFile[];
};

/**
 * The files of one kind: the user's, then the project's, each by name. Never
 * throws, and a file that can't be used never costs the others: it is in
 * `problems`. A folder that isn't there holds none.
 *
 * No two have the same name: a built-in's can't be taken, nor the user's by a
 * project. `unread` has the names of files that weren't looked into, which
 * belong to a problem with their folder.
 */
export async function loadDefinitionFiles<T extends object>({
  kind,
  userDir,
  workspaceRoot,
  builtIn,
  hiddenByUser,
  parse,
}: {
  kind: DefinitionKind;
  /** The user's `~/.config/newcode`; null reads none. */
  userDir: string | null;
  /** Its `.newcode` is read; null reads none. */
  workspaceRoot: string | null;
  /** Names a file can't take, and what to tell its owner. */
  builtIn: ReadonlyMap<string, string>;
  /** What to say of a project's file whose name the user has taken. */
  hiddenByUser: (name: string) => string;
  parse: (file: DefinitionFile) => T | Problem;
}): Promise<Loaded<T>> {
  const builtInNames = [...builtIn].map(
    ([name, message]): [string, Problem] => [
      name,
      { kind: "built_in_name", message },
    ],
  );
  const users =
    userDir === null
      ? { items: [], problems: [], unread: [], names: [] }
      : await loadFolder({
          kind,
          source: "user",
          base: userDir,
          taken: new Map(builtInNames),
          parse,
        });
  if (workspaceRoot === null) {
    const { names: _names, ...loaded } = users;
    return loaded;
  }
  // Also those of files that can't be used: a name must not change its
  // meaning while the user's file is half written.
  const usersNames = users.names.map((name): [string, Problem] => [
    name,
    { kind: "hidden_by_user", message: hiddenByUser(name) },
  ]);
  const project = await loadFolder({
    kind,
    source: "project",
    base: workspaceRoot,
    taken: new Map([...usersNames, ...builtInNames]),
    parse,
  });
  return {
    items: [...users.items, ...project.items],
    problems: [...users.problems, ...project.problems],
    unread: [...users.unread, ...project.unread],
  };
}

const isProblem = (value: object): value is Problem =>
  "kind" in value && "message" in value;

async function loadFolder<T extends object>({
  kind,
  source,
  base,
  taken,
  parse,
}: {
  kind: DefinitionKind;
  source: FileSource;
  base: string;
  /** Names that a file here can't have, and why. */
  taken: ReadonlyMap<string, Problem>;
  parse: (file: DefinitionFile) => T | Problem;
}): Promise<Loaded<T> & { names: string[] }> {
  const items: T[] = [];
  const problems: FileProblem[] = [];
  const shownFolder = source === "user" ? kind : projectFolder(kind);
  const folder = path.join(base, shownFolder);
  // The user's commands were first, and are known by the file's name alone.
  const shownPath = (file: string) =>
    source === "user" && kind === "commands" ? file : `${shownFolder}/${file}`;
  // The YAML parser's message and field names come from the file too.
  function addProblem(file: string | null, { kind: why, message }: Problem) {
    const problem: FileProblem = {
      file: plainLine(file ?? kind),
      source,
      path: file === null ? shownFolder : plainLine(shownPath(file)),
      kind: why,
      message: plainLine(message),
    };
    problems.push(problem);
    return problem;
  }
  const leaveOut = (files: readonly string[], problem: FileProblem) =>
    files.map((file) => ({ name: nameOf(file), problem }));

  const listed = await listFiles(kind, source, base, folder);
  if ("kind" in listed) {
    const problem = addProblem(null, listed);
    const files = await filesIn(folder).catch(() => []);
    return {
      items,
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
        kind,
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
    const item = isProblem(result) ? result : parse(result);
    if (isProblem(item)) {
      addProblem(file, item);
    } else {
      items.push(item);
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
  return { items, problems, unread, names: listed.names.map(nameOf) };
}

const filesIn = async (folder: string) =>
  (await readdir(folder)).filter(isDefinitionFile).sort();

const nameOf = (file: string) => file.slice(0, -".md".length);

/**
 * The names of the files, and the folder that each must really be in. The
 * user's own folder of commands may be a link to anywhere, as people who keep
 * their settings in a repository have it: then its files must be in what it
 * leads to. No other folder gets such freedom (ADR-0020).
 */
async function listFiles(
  kind: DefinitionKind,
  source: FileSource,
  base: string,
  folder: string,
): Promise<{ root: string; names: string[] } | Problem> {
  try {
    const isInside = isWithin(await realpath(base), await realpath(folder));
    if (!isInside && !(source === "user" && kind === "commands")) {
      return {
        kind: "outside",
        message:
          source === "user"
            ? "It is a link that leads out of newcode's settings folder. Put the files in it, or link each folder above it instead."
            : "It is a link that leads out of the project.",
      };
    }
    return { root: isInside ? base : folder, names: await filesIn(folder) };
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
  kind,
  source,
  root,
  folder,
  file,
  shownPath,
  taken,
}: {
  kind: DefinitionKind;
  source: FileSource;
  root: string;
  folder: string;
  file: string;
  shownPath: string;
  taken: ReadonlyMap<string, Problem>;
}): Promise<DefinitionFile | Problem> {
  const name = nameOf(file);
  if (!DEFINITION_NAME.test(name)) {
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
    return describeRead(read.kind, kind, source);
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
  const fields = readYaml(parts.fields);
  if (!fields.ok) {
    return fields.problem;
  }
  if (hasProto(fields.value)) {
    // Zod leaves it out without a word, also of a strict object.
    return { kind: "bad_field", message: "Unknown field: __proto__." };
  }
  if (parts.body === "") {
    return {
      kind: "empty_prompt",
      message: "There is no text after the second ---.",
    };
  }
  return {
    name,
    source,
    path: shownPath,
    text: read.text,
    digest: read.digest,
    fields: fields.value,
    body: parts.body,
  };
}

function describeRead(
  why: Extract<
    Awaited<ReturnType<typeof readTextWithin>>,
    { ok: false }
  >["kind"],
  kind: DefinitionKind,
  source: FileSource,
): Problem {
  switch (why) {
    case "outside":
      return {
        kind: why,
        message: `It is a link that leads out of the ${source === "user" ? `${kind} folder` : "project"}.`,
      };
    case "not_a_file":
      return { kind: why, message: "It isn't a file." };
    case "too_large":
      return { kind: why, message: "It is over 16 KB." };
    case "not_text":
      return { kind: why, message: "It isn't UTF-8 text." };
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
function splitFile(content: string): { fields: string; body: string } | null {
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
    body: lines
      .slice(end + 1)
      .join("\n")
      .trim(),
  };
}

/** As deep as the fields of any kind go: aliases can make it endless. */
function hasProto(fields: unknown, depth = 0): boolean {
  return (
    typeof fields === "object" &&
    fields !== null &&
    (Object.hasOwn(fields, "__proto__") ||
      (depth === 0 &&
        Object.values(fields).some((value) => hasProto(value, 1))))
  );
}

function readYaml(
  yaml: string,
): { ok: true; value: unknown } | { ok: false; problem: Problem } {
  try {
    // Nothing between the lines.
    return { ok: true, value: Bun.YAML.parse(yaml) ?? {} };
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      problem: {
        kind: "bad_yaml",
        message: `The part between the --- lines isn't valid YAML (${said}). A description with ": " in it needs quotes.`,
      },
    };
  }
}

/** Whether the part between the --- lines has a field, whatever is in it. */
export function hasField(fields: unknown, name: string): boolean {
  const parsed = z.record(z.string(), z.unknown()).safeParse(fields);
  return parsed.success && Object.hasOwn(parsed.data, name);
}
