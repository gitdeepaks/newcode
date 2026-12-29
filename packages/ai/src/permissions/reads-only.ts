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
  file: ["-C"],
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
  // `--pre` runs a command for each file.
  rg: ["--pre"],
  seq: [],
  sort: ["-o", "--output"],
  stat: [],
  tail: [],
  test: [],
  "[": [],
  tr: [],
  tree: ["-o"],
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

/** Options of git's that write a file or start a program. */
const GIT_WRITES_OR_STARTS = [
  "--output",
  "--output-directory",
  "--ext-diff",
  "--open-files-in-pager",
  "--textconv",
];

function writesOrStarts(command: string, arg: string): boolean {
  if (arg.startsWith("--")) {
    // Git also takes the start of a name, if no other option has it.
    const [name = ""] = arg.split("=");
    return (
      name.length > 2 &&
      GIT_WRITES_OR_STARTS.some((option) => option.startsWith(name))
    );
  }
  // `-O` opens what `git grep` finds, also as in `-nOless`.
  return command === "grep" ? /^-[^-]*O/.test(arg) : arg.startsWith("-O");
}

/**
 * Whether a command with these words only reads: they must be all of it,
 * with no variable or substitution among them.
 */
export function onlyReads(words: readonly string[]): boolean {
  const [name, ...args] = words;
  if (name === undefined) {
    return false;
  }
  if (name === "git") {
    const [command, ...rest] = args;
    return (
      command !== undefined &&
      GIT_READERS.has(command) &&
      !rest.some((arg) => writesOrStarts(command, arg))
    );
  }
  // `uniq in out` writes to `out`.
  if (name === "uniq") {
    return args.filter((arg) => !arg.startsWith("-")).length <= 1;
  }
  if (name === "printf") {
    return !args.some((arg) => arg.startsWith("-v"));
  }
  const refused = Object.hasOwn(READERS, name) ? READERS[name] : undefined;
  return (
    refused !== undefined &&
    !args.some((arg) => refused.some((option) => isOption(arg, option)))
  );
}

/** `-o`, also as in `-uo` or `-ofile`; `--output`, also as `--output=x`. */
function isOption(arg: string, option: string): boolean {
  if (option.startsWith("--")) {
    return arg === option || arg.startsWith(`${option}=`);
  }
  const letter = option.slice(1);
  return letter.length === 1
    ? /^-[^-]/.test(arg) && arg.slice(1).split("").includes(letter)
    : arg === option;
}
