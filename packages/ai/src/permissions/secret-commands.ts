import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import { plainLine } from "../definitions/plain-line";
import { isHiddenFile } from "../sandbox/hidden-files";
import { createSecretCheck } from "../sandbox/secret-files";
import { FROM_INPUT } from "./code-commands";
import { type Args, has, hasExactly, parseOptions, valuesOf } from "./options";
import type { ShellWord } from "./read-shell";
import { type Context, isFolder, pathsOf, type Risk } from "./risk";

/**
 * Which commands print a file that may hold a secret. What they print goes to
 * the model, so they are asked about like `read_file` (ADR-0016). It knows
 * common commands by the names of the files; a script can read what it likes.
 */

const GOES_OUT = "what it prints will be sent to the model provider";
/** Files that a question names. */
const NAMED_FILES = 3;

function secretRisk(
  verb: string,
  files: readonly string[],
  { root }: Context,
): Risk {
  const named = files
    .slice(0, NAMED_FILES)
    .map((file) => plainLine(path.relative(root, file) || "."));
  const others = files.length - named.length;
  return {
    effect: "ask",
    reason: `${verb} ${named.join(", ")}${others > 0 ? ` and ${others} more` : ""}, which may hold secrets, and ${GOES_OUT}`,
    needsAnswer: "secret",
  };
}

// Files -----------------------------------------------------------------------

/** These print what is in the files they are given. */
const PRINTS =
  /^(?:cat|tac|nl|head|tail|less|more|bat|batcat|sed|awk|gawk|cut|sort|uniq|tr|diff|sdiff|cmp|comm|paste|fold|fmt|pr|rev|column|jq|yq|od|xxd|hexdump|strings|base64|base32|e?grep|[fz]grep|rg|ag|ack|dd|openssl|envsubst|xargs)$/;
const GREP = /^(?:[efz]?grep|rg|ag|ack)$/;
/** These search a folder without being told to. */
const SEARCHES_FOLDERS = /^(?:rg|ag|ack)$/;

const GREP_VALUES =
  "e f A B C m d D g t T regexp file after-context before-context context max-count include exclude exclude-dir glob iglob type type-not max-depth";

/** The secret files that a command prints, for one that runs unhindered. */
export function assessPrintedFiles(
  name: string,
  args: Args,
  context: Context,
): Risk | null {
  if (name === "git") {
    // Git's own files are in `assessPrintedHistory`.
    return args.some(({ text }) => text === "--no-index")
      ? found(namedSecrets(args, context), context)
      : null;
  }
  if (!PRINTS.test(name)) {
    return null;
  }
  const options = parseOptions(
    args,
    GREP.test(name) ? { values: GREP_VALUES } : {},
  );
  if (!GREP.test(name)) {
    return found(
      [
        ...namedSecrets(args, context),
        ...(name === "diff" && has(options, "r recursive")
          ? secretsUnder(options.operands, context)
          : []),
      ],
      context,
    );
  }
  const hasPattern = has(options, "e f regexp file");
  const targets = options.operands.slice(hasPattern ? 0 : 1);
  const isRecursive =
    SEARCHES_FOLDERS.test(name) ||
    has(options, "r R recursive dereference-recursive") ||
    valuesOf(options, "d directories").some(({ text }) => text === "recurse");
  const isSearched = searchScope(name, options, context);
  return found(
    [
      ...namedSecrets([...targets, ...valuesOf(options, "f file")], context),
      ...(isRecursive
        ? secretsUnder(
            targets.length === 0 ? [HERE] : targets,
            context,
            isSearched,
          )
        : []),
    ],
    context,
  );
}

const HERE: ShellWord = {
  text: ".",
  raw: ".",
  isFixed: true,
  isPattern: false,
  splits: false,
};

/** `< .env`, for any command that may print its input. */
export function assessPrintedInput(files: Args, context: Context): Risk | null {
  return found(namedSecrets(files, context), context);
}

const found = (files: readonly string[], context: Context) =>
  files.length === 0 ? null : secretRisk("shows", [...new Set(files)], context);

/** Whether a search that starts in a folder looks at a file below it. */
type IsSearched = (file: string, from: string) => boolean;

/** Which files a search looks at, by its options. */
function searchScope(
  name: string,
  options: ReturnType<typeof parseOptions>,
  { folders }: Context,
): IsSearched {
  const globs = (names: string) =>
    valuesOf(options, names).map(({ text }) => text);
  const isIn = (file: string, patterns: readonly string[]) =>
    patterns.some((pattern) =>
      [
        path.basename(file),
        ...folders.map((folder) => path.relative(folder, file)),
      ].some((each) => new Bun.Glob(pattern).match(each)),
    );
  if (SEARCHES_FOLDERS.test(name)) {
    const wanted = globs("g glob iglob");
    const positive = wanted.filter((glob) => !glob.startsWith("!"));
    const negative = wanted
      .filter((glob) => glob.startsWith("!"))
      .map((glob) => glob.slice(1));
    const showsHidden =
      has(options, "u unrestricted hidden") || hasExactly(options, ".");
    return (file) =>
      !isIn(file, negative) &&
      (positive.length > 0
        ? isIn(file, positive)
        : showsHidden || !/(?:^|\/)\.[^/]+$/.test(file));
  }
  const include = globs("include");
  const exclude = globs("exclude");
  const excludedFolders = globs("exclude-dir");
  return (file, from) =>
    (include.length === 0 || isIn(file, include)) &&
    !isIn(file, exclude) &&
    // Not the folders above it: a project can be in one named `build`.
    !path
      .dirname(path.relative(from, file))
      .split(path.sep)
      .some((part) =>
        excludedFolders.some((pattern) => new Bun.Glob(pattern).match(part)),
      );
}

function secretCheckOf({ root, home, ownDirs }: Context) {
  return createSecretCheck({ root, home: home ?? root, ownDirs });
}

/** Secret files that are there and that a word names, also with wildcards. */
function namedSecrets(words: Args, context: Context): string[] {
  const isSecret = secretCheckOf(context);
  return words.flatMap((word) => {
    if (word === FROM_INPUT || !word.isFixed) {
      return [];
    }
    if (word.isPattern) {
      return expand(word, context).flatMap((file) => secretAt(file, isSecret));
    }
    // `--file=.env`, `-f.env` and `if=.env` name one too.
    const [, value] = /^(?:--?)?[\w-]+=(.+)$/s.exec(word.text) ?? [];
    const texts = [
      word.text,
      ...(value === undefined ? [] : [value]),
      ...(/^-[^-]/.test(word.text) ? [word.text.slice(2)] : []),
    ].filter((text) => text !== "");
    return texts.flatMap((text) =>
      pathsOf({ ...word, text, raw: text }, context).flatMap((file) =>
        secretAt(file, isSecret),
      ),
    );
  });
}

/** The file itself where a link leads to one. */
function secretAt(file: string, isSecret: (file: string) => boolean): string[] {
  if (!existsSync(file) || isFolder(file)) {
    return [];
  }
  return [realPathOf(file), file].filter(isSecret).slice(0, 1);
}

/** The files that bash puts in the place of a pattern, part by part. */
function expand({ text }: ShellWord, context: Context): string[] {
  const parts = text.split("/");
  const start = parts.findIndex((part) => /[*?[]/.test(part));
  const before = parts.slice(0, start).join("/");
  const from = pathsOf(
    {
      ...HERE,
      text: before === "" && text.startsWith("/") ? "/" : before || ".",
    },
    context,
  );
  return parts.slice(start).reduce<string[]>(
    (folders, part) =>
      folders.flatMap((folder) =>
        /[*?[]/.test(part)
          ? entriesOf(folder)
              .filter(
                ({ name }) =>
                  // As in bash, `*` leaves out names with a dot.
                  (!name.startsWith(".") || part.startsWith(".")) &&
                  new Bun.Glob(part).match(name),
              )
              .map(({ name }) => path.join(folder, name))
          : [path.join(folder, part)],
      ),
    from,
  );
}

/** Folders and files looked at for one command. */
const MAX_ENTRIES = 50_000;
/** Git's own, and packages, whose certificates aren't the user's. */
const SKIPPED_FOLDERS = new Set([".git", "node_modules", "site-packages"]);

/** The secret files in the folders that a command goes through. */
function secretsUnder(
  words: Args,
  context: Context,
  isSearched: IsSearched = () => true,
): string[] {
  const isSecret = secretCheckOf(context);
  return words
    .filter(({ isFixed }) => isFixed)
    .flatMap((word) =>
      word.isPattern ? expand(word, context) : pathsOf(word, context),
    )
    .filter(isFolder)
    .flatMap((from) =>
      secretsBelow(from, isSecret).filter((file) => isSearched(file, from)),
    );
}

function secretsBelow(
  from: string,
  isSecret: (file: string) => boolean,
): string[] {
  const secrets: string[] = [];
  const queue = [from];
  let left = MAX_ENTRIES;
  for (const folder of queue) {
    for (const entry of entriesOf(folder)) {
      left -= 1;
      if (left < 0) {
        return secrets;
      }
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) {
          queue.push(file);
        }
      } else if (isSecret(file)) {
        secrets.push(file);
      }
    }
  }
  return secrets;
}

function entriesOf(folder: string) {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}

// Git's history ---------------------------------------------------------------

/** These print what is in files, unless an option says otherwise. */
const SHOWS_CONTENT =
  /^(?:show|diff|difftool|range-diff|grep|blame|annotate|cat-file|archive|fast-export|format-patch|unpack-file)$/;
/** These only do with an option that asks for it. */
const MAY_SHOW_CONTENT =
  /^(?:log|whatchanged|reflog|stash|diff-tree|diff-index|diff-files)$/;
const PATCH =
  "p u U c L W patch unified cc function-context patch-with-stat patch-with-raw binary remerge-diff";
const ONLY_NAMES =
  "s q no-patch name-only name-status stat shortstat numstat summary dirstat raw quiet";

/** Options that take a value, where that could be read as something else. */
const GIT_VALUES: Readonly<Record<string, string>> = {
  grep: "e f A B C m O",
  blame: "L S",
  archive: "o output prefix format remote",
  "format-patch": "o output-directory",
};
const DIFF_VALUES = "S G O n L U l o output format author since until grep";

/**
 * A git command that prints files from its history, where git has a file that
 * may hold a secret. `context.folders` are the ones that git runs in.
 */
export function assessPrintedHistory(
  command: string,
  args: Args,
  context: Context,
): Risk | null {
  const { secretsInGit, folders } = context;
  if (secretsInGit === undefined || !showsContent(command, args)) {
    return null;
  }
  const inFolders = folders.map(secretsInGit);
  if (inFolders.some((files) => files === null)) {
    return {
      effect: "ask",
      reason: `prints files from git's history, which took too long to search for ones that may hold secrets, and ${GOES_OUT}`,
    };
  }
  const isShown = shownBy(command, args, folders);
  const secrets = [
    ...new Set(inFolders.flatMap((files) => files ?? [])),
  ].filter(isShown);
  return secrets.length === 0
    ? null
    : secretRisk("can print from git:", secrets, context);
}

function showsContent(command: string, args: Args): boolean {
  const options = parseOptions(args, {
    values: GIT_VALUES[command] ?? DIFF_VALUES,
  });
  if (MAY_SHOW_CONTENT.test(command)) {
    return has(options, PATCH);
  }
  if (!SHOWS_CONTENT.test(command)) {
    return false;
  }
  switch (command) {
    case "grep":
      return !hasExactly(
        options,
        "l L c q files-with-matches files-without-match name-only count quiet",
      );
    case "cat-file":
      return !hasExactly(options, "t s e batch-check");
    case "show":
    case "diff":
      return has(options, PATCH) || !hasExactly(options, ONLY_NAMES);
    default:
      return true;
  }
}

/** Whether a command that names paths may print a file, by its real path. */
function shownBy(
  command: string,
  args: Args,
  folders: readonly string[],
): (file: string) => boolean {
  if (args.some((word) => word === FROM_INPUT || !word.isFixed)) {
    return () => true;
  }
  const end = args.findIndex(({ text }) => text === "--");
  const options = parseOptions(end === -1 ? args : args.slice(0, end), {
    values: GIT_VALUES[command] ?? DIFF_VALUES,
  });
  const isPattern = command === "grep" && !has(options, "e f");
  const before = options.operands
    .slice(isPattern ? 1 : 0)
    .map(({ text }) => text);

  // `HEAD:src/a.ts` is that file and no other, and `HEAD:src` that folder.
  const objects = before.flatMap((text) => objectPath(text) ?? []);
  const isInObject = (file: string) =>
    objects.some((object) => mayHold(object, folders, file));
  if (end === -1 && objects.length > 0 && objects.length === before.length) {
    return isInObject;
  }
  const specs = [
    ...before.filter((text) =>
      folders.some((folder) => existsSync(path.resolve(folder, text))),
    ),
    ...(end === -1 ? [] : args.slice(end + 1).map(({ text }) => text)),
  ].map(readPathspec);
  const wanted = specs.filter(({ isExclude }) => !isExclude);
  const left = specs.filter(({ isExclude }) => isExclude);
  return (file) =>
    isInObject(file) ||
    folders.some(
      (folder) =>
        (wanted.length === 0 ||
          wanted.some((spec) => mayMatch(spec, folder, file) !== false)) &&
        !left.some((spec) => mayMatch(spec, folder, file) === true),
    );
}

/**
 * The path in `HEAD:src/a.ts` and `:0:a.ts`. Null for a commit, also one with
 * a colon: `:/text of its message` and `HEAD@{10:00}`.
 */
function objectPath(text: string): string | null {
  if (text.startsWith(":/")) {
    return null;
  }
  const [, file] = /^(?:[^:{]|\{[^}]*\})*:(?:\d:)?(.+)$/s.exec(text) ?? [];
  return file ?? null;
}

/** Whether what a commit has at a path is a secret file, or a folder with it. */
function mayHold(
  object: string,
  folders: readonly string[],
  file: string,
): boolean {
  if (isHiddenFile(path.posix.normalize(object))) {
    return true;
  }
  // From the folder that git runs in.
  if (/^\.\.?(?:\/|$)/.test(object)) {
    return folders.some((folder) =>
      isAtOrBelow(path.resolve(folder, object), file),
    );
  }
  // From the repository's top, which isn't known here.
  return `${file}/`.includes(`/${object.replace(/\/+$/, "")}/`);
}

const isAtOrBelow = (place: string, file: string) =>
  file === place || file.startsWith(place === "/" ? "/" : `${place}/`);

type Pathspec = {
  isExclude: boolean;
  /** Null for one with rules that aren't followed here. */
  text: string | null;
};

/** `src`, `*.ts`, `:!.env` and `:(exclude).env`. */
function readPathspec(text: string): Pathspec {
  if (!text.startsWith(":")) {
    return { isExclude: false, text };
  }
  const [, short] = /^:[!^]([^!^/:(].*)$/s.exec(text) ?? [];
  const [, long] = /^:\(exclude\)(.*)$/s.exec(text) ?? [];
  const excluded = short ?? long;
  return excluded === undefined
    ? { isExclude: /^:(?:[!^/]*[!^]|\([^)]*exclude)/.test(text), text: null }
    : { isExclude: true, text: excluded };
}

/** Whether git takes a file for a pathspec; null when that isn't known. */
function mayMatch(
  { text }: Pathspec,
  folder: string,
  file: string,
): boolean | null {
  if (text === null || /[[\\]/.test(text)) {
    return null;
  }
  const full = path.resolve(folder, text);
  if (isAtOrBelow(full, file)) {
    return true;
  }
  // In git, `*` stands for a `/` too.
  const pattern = full
    .split(/([*?])/)
    .map((part) =>
      part === "*" ? "[\\s\\S]*" : part === "?" ? "." : RegExp.escape(part),
    )
    .join("");
  return new RegExp(`^${pattern}(?:/|$)`).test(file);
}
