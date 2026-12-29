import type { ShellWord } from "./read-shell";

/**
 * Commands known to only read, with the options that would make them do more.
 * Without a sandbox, the CLI asks before any other (ADR-0017). Short on
 * purpose: what isn't here is asked about.
 */
const READERS: Readonly<Record<string, readonly string[]>> = {
  basename: [],
  cat: [],
  cd: [],
  cmp: [],
  cut: [],
  date: ["-s", "--set"],
  df: [],
  diff: [],
  dirname: [],
  du: [],
  echo: [],
  false: [],
  file: ["-C", "--compile"],
  // These run commands or write their list to a file.
  find: [
    "-delete",
    "-exec",
    "-execdir",
    "-ok",
    "-okdir",
    "-fprint",
    "-fprint0",
    "-fprintf",
    "-fls",
  ],
  grep: [],
  head: [],
  jq: [],
  ls: [],
  nl: [],
  pwd: [],
  readlink: [],
  realpath: [],
  // These run a command.
  rg: ["--pre", "--hostname-bin"],
  seq: [],
  sort: ["-o", "--output", "--compress-program"],
  stat: [],
  tail: [],
  // The name of a variable can have a sum in it, which can set another.
  test: ["-v"],
  "[": ["-v"],
  tr: [],
  // `-R` writes a file in each folder.
  tree: ["-o", "-R"],
  true: [],
  uname: [],
  wc: [],
  which: [],
  whoami: [],
};

/** Git commands that only show something. */
const GIT_READERS = new Set([
  "blame",
  "describe",
  "diff",
  "grep",
  "log",
  "ls-files",
  "rev-parse",
  "shortlog",
  "show",
  "status",
]);

/** Long options of git's that write a file or start a program. */
const GIT_WRITES_OR_STARTS = [
  "--output",
  "--output-directory",
  "--ext-diff",
  "--open-files-in-pager",
  "--textconv",
  // The user's settings, or the project's, say what shows the manual.
  "--help",
];

/** Those where all after `--` are names; `find` goes on with its actions. */
const ENDS_OPTIONS = new Set(["file", "git", "grep", "rg", "sort", "tree"]);

/** What only prints in a format of `printf`; `%n` sets a variable. */
const PRINTS = /%(?:%|[-+ #0]*\d*(?:\.\d*)?[bcdeEfgGiosuxXq])/g;

function writesOrStarts(command: string, arg: string): boolean {
  // `-O` opens what `git grep` finds, also as in `-nOless`.
  return arg.startsWith("--")
    ? GIT_WRITES_OR_STARTS.some((option) => isOption(arg, option))
    : command === "grep"
      ? /^-[^-]*O/.test(arg)
      : arg.startsWith("-O");
}

/**
 * Whether a command with these words only reads: they must be all of it,
 * with no variable or substitution among them.
 */
export function onlyReads(words: readonly ShellWord[]): boolean {
  const [name, ...args] = words.map(({ text }) => text);
  if (name === undefined) {
    return false;
  }
  if (name === "git") {
    const [command, ...rest] = args;
    return (
      command !== undefined &&
      GIT_READERS.has(command) &&
      !rest.some((arg) => writesOrStarts(command, arg)) &&
      !words.some(mayBecomeOption)
    );
  }
  // `uniq in out` writes to `out`, and `-` is a name too.
  if (name === "uniq") {
    const end = args.indexOf("--");
    const files = args.filter(
      (arg, at) =>
        (end !== -1 && at > end) || arg === "-" || !arg.startsWith("-"),
    );
    return files.length <= 1 && !words.some(({ isPattern }) => isPattern);
  }
  if (name === "printf") {
    const format = words[args[0] === "--" ? 2 : 1];
    return (
      !args.some((arg) => arg.startsWith("-v")) &&
      !words.some(mayBecomeOption) &&
      format?.isPattern !== true &&
      !(format?.text ?? "").replace(PRINTS, "").includes("%")
    );
  }
  const refused = Object.hasOwn(READERS, name) ? READERS[name] : undefined;
  return (
    refused !== undefined &&
    !args.some((arg) => refused.some((option) => isOption(arg, option))) &&
    (refused.length === 0 || !words.some(mayBecomeOption))
  );
}

/**
 * Whether what bash puts in place of a wildcard or a list can look like an
 * option, such as the name of a file. Where the command takes `--`, not after
 * it, unless that belongs to the option before it.
 */
function mayBecomeOption(
  { raw, isPattern }: ShellWord,
  index: number,
  words: readonly ShellWord[],
): boolean {
  const isAfterOptions =
    ENDS_OPTIONS.has(words[0]?.text ?? "") &&
    words
      .slice(0, index)
      .some(
        ({ text }, at) =>
          text === "--" && words[at - 1]?.text.startsWith("-") === false,
      );
  return isPattern && /^[^\w./~]/.test(raw) && !isAfterOptions;
}

/**
 * `-o`, also as in `-uo` or `-ofile`; `--output`, also as `--output=x`, and as
 * `--outp`: many programs take the start of a name for all of it.
 */
function isOption(arg: string, option: string): boolean {
  if (option.startsWith("--")) {
    const [name = ""] = arg.split("=");
    return name.length > 2 && option.startsWith(name);
  }
  const letter = option.slice(1);
  return letter.length === 1
    ? /^-[^-]/.test(arg) && arg.slice(1).split("").includes(letter)
    : arg === option;
}
