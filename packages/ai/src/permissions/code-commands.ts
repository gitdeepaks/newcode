import path from "node:path";
import { type Args, parseOptions, valuesOf } from "./options";
import { plain, type ShellWord } from "./read-shell";
import {
  ask,
  assessWrites,
  type Context,
  deny,
  type Risk,
  UNKNOWN,
  worst,
} from "./risk";
import { type Earlier, fillIn } from "./variables";

/** Commands that run code: shells, interpreters, and scripts by path. */

// Downloads -------------------------------------------------------------------

const DOWNLOADS = new Set(["curl", "wget"]);
const RUNS_DOWNLOAD = "runs code straight from the internet";

const isDownload = ({ words }: Earlier) =>
  words.some(({ text }) => DOWNLOADS.has(path.basename(text)));

const printsDownload = ({ isFixed, text }: ShellWord) =>
  !isFixed && /\b(?:curl|wget)\b/.test(text);

/** Also for `/dev/./stdin`. */
export const isStdin = ({ text }: ShellWord) =>
  /^(?:-|\/dev\/stdin|\/dev\/fd\/\d+|\/proc\/self\/fd\/\d+)$/.test(
    path.posix.normalize(text),
  );

/** These can save what a download before them printed or saved. */
const PASSES_ON = /^(?:tee|cp|mv|ln|dd|install|unzip|tar|gunzip|gzip|base64)$/;

/**
 * Whether a command before this one saved a file by that name, or one after
 * a download did with what it got.
 */
function wasDownloaded(file: ShellWord, { earlier }: Context): boolean {
  const name = path.basename(file.text);
  const first = earlier.findIndex(isDownload);
  return (
    first !== -1 &&
    earlier.slice(first).some((command) => {
      const { words, writesTo, isFed } = command;
      const isSaving =
        isDownload(command) ||
        isFed ||
        words.some(({ text }) => PASSES_ON.test(path.basename(text)));
      return (
        isSaving &&
        // Also `-ofile`.
        [...words, ...writesTo].some(({ text }) => text.endsWith(name))
      );
    })
  );
}

/** A script named by its path. What is in it isn't read. */
export function assessScriptFile(
  file: ShellWord,
  context: Context,
): Risk | null {
  if (printsDownload(file)) {
    return deny(RUNS_DOWNLOAD);
  }
  if (!wasDownloaded(file, context)) {
    return null;
  }
  // The next download can be another script.
  context.seen.isOpen = true;
  return ask("runs a script it just downloaded");
}

/**
 * A script given as words, which bash joins. Where a word isn't known, what
 * it will run isn't either.
 */
export function assessCode(
  words: Args,
  context: Context,
  isInPlace = false,
): Risk | null {
  if (words.some(printsDownload)) {
    return deny(RUNS_DOWNLOAD);
  }
  return worst([
    context.assessNested(
      words.map(({ text }) => text).join(" "),
      context,
      isInPlace,
    ),
    words.every(({ isFixed }) => isFixed) ? null : ask(UNKNOWN),
  ]);
}

/** The word that `xargs` adds. What it says comes from its input. */
export const FROM_INPUT: ShellWord = {
  text: "",
  raw: "",
  isFixed: false,
  isPattern: false,
  splits: true,
};

/** Code that comes in through a pipe, a file or a here-document. */
function assessInput(
  context: Context,
  assess: (input: ShellWord) => Risk | null,
): Risk | null {
  context.seen.isOpen = true;
  if (context.input !== null) {
    return assess(context.input);
  }
  return context.earlier.some(isDownload) ? deny(RUNS_DOWNLOAD) : null;
}

// Shells ----------------------------------------------------------------------

export const SHELLS = new Set(
  "sh bash zsh dash ksh mksh ash fish csh tcsh".split(" "),
);

/** `bash -xc 'script' name`, `bash -s arg` or `bash file arg`. */
function parseShellArgs(args: Args) {
  let takesScript = false;
  let readsInput = false;
  let index = 0;
  while (index < args.length) {
    const text = args[index]?.text ?? "";
    if (text === "-" || text === "--") {
      index += 1;
      break;
    }
    if (/^--./.test(text)) {
      index += /^--(?:rcfile|init-file)$/.test(text) ? 2 : 1;
      continue;
    }
    if (!/^[-+]./.test(text)) {
      break;
    }
    takesScript ||= text.startsWith("-") && text.includes("c");
    readsInput ||= text.startsWith("-") && text.includes("s");
    // `-o pipefail`: the name of the setting is a word of its own.
    index += 1 + (text.match(/o/gi)?.length ?? 0);
  }
  return {
    takesScript,
    readsInput,
    first: args[index],
    rest: args.slice(index + 1),
  };
}

const word = (text: string): ShellWord => ({
  text,
  raw: text,
  isFixed: true,
  isPattern: false,
  splits: false,
});
const SET = word("set");
const DASHES = word("--");
const NO_FILES = {
  writesTo: [],
  input: null,
  isFed: false,
  runsLater: false,
  isCertain: true,
};

export function assessShell(args: Args, context: Context): Risk | null {
  const { takesScript, readsInput, first, rest } = parseShellArgs(args);
  if (first === FROM_INPUT) {
    return assessShellInput({ ...context, input: null });
  }
  if (takesScript) {
    // The first one after the script is `$0`.
    const given = { words: [SET, DASHES, ...rest.slice(1)], ...NO_FILES };
    return first === undefined
      ? null
      : assessCode([first], {
          ...context,
          earlier: [...context.earlier, given],
        });
  }
  return first === undefined || readsInput || isStdin(first)
    ? assessShellInput(context)
    : assessSourceFile(first, context);
}

function assessShellInput(context: Context): Risk | null {
  const risk = assessInput(context, (input) => {
    const variants = fillIn([input], context);
    return variants === null
      ? ask(UNKNOWN)
      : worst(variants.map((words) => assessCode(words, context)));
  });
  return context.input === null ? (risk ?? ask(UNKNOWN)) : risk;
}

/** A script file, unless the word may turn out to be an option or code. */
function assessSourceFile(file: ShellWord, context: Context): Risk | null {
  const isFile = file.isFixed || /^(?:"\$\{?\w+\}?\/|[^"$`<])/.test(file.raw);
  return assessScriptFile(file, context) ?? (isFile ? null : ask(UNKNOWN));
}

/** `source file` and `. file`. */
export function assessSource(args: Args, context: Context): Risk | null {
  const [file] = withoutDashes(args);
  if (file === undefined) {
    return null;
  }
  return isStdin(file)
    ? assessShellInput(context)
    : assessSourceFile(file, context);
}

export const assessEval = (args: Args, context: Context): Risk | null =>
  assessCode(withoutDashes(args), context, true);

const withoutDashes = (args: Args): Args =>
  args[0]?.text === "--" ? args.slice(1) : args;

// Interpreters ----------------------------------------------------------------

/** The letters that take code, and the options before a file with a value. */
const INTERPRETERS: [RegExp, { code: RegExp; values: string }][] = [
  [/^python[\d.]*$/, { code: /^-[a-zA-Z]*c/, values: "W X m" }],
  [
    /^(?:node|tsx|ts-node)$/,
    {
      code: /^(?:-[a-zA-Z]*[ep]|--(?:eval|print)\b)/,
      values: "r C require import loader conditions env-file",
    },
  ],
  [/^deno$/, { code: /^eval$/, values: "" }],
  [/^perl$/, { code: /^-[a-zA-Z]*[eE]/, values: "I" }],
  [/^ruby$/, { code: /^-[a-zA-Z]*e/, values: "I r" }],
  [/^php$/, { code: /^-[a-zA-Z]*[rBRE]/, values: "c d" }],
];

const RISKY_CODE =
  /rmtree|\brm(?:Sync|dir|dirSync)?\s*\(|unlink|os\.remove|child_process|subprocess|os\.(?:system|popen|exec)|\bexec(?:Sync|File)?\s*\(|\bspawn|\bsystem\s*\(|rimraf|File\.delete|FileUtils|\$`/;

/** A quick look, not an analysis. */
export const assessCodeText = (code: string): Risk | null =>
  RISKY_CODE.test(plain(code))
    ? ask("runs code that deletes files or starts other commands")
    : null;

export const assessCodeInput = (context: Context): Risk | null =>
  assessInput(context, (input) =>
    printsDownload(input) ? deny(RUNS_DOWNLOAD) : assessCodeText(input.text),
  );

/** A program that names newcode's own folders probably changes them. */
function namesOwnFolder(words: Args, { ownDirs, home }: Context): boolean {
  const names = ownDirs.map((folder) =>
    home !== null && folder.startsWith(home + path.sep)
      ? path.relative(home, folder)
      : folder,
  );
  return words.some(({ text }) => names.some((name) => text.includes(name)));
}

/** Undefined if `name` is no interpreter. */
export function assessInterpreter(
  name: string,
  args: Args,
  context: Context,
): Risk | null | undefined {
  const found = INTERPRETERS.find(([pattern]) => pattern.test(name));
  if (found === undefined) {
    return undefined;
  }
  const [, { code, values }] = found;
  const start = args.findIndex(({ text }) => code.test(text));
  if (start !== -1) {
    const given = [
      ...args.slice(start),
      ...(context.input === null ? [] : [context.input]),
    ];
    // `perl -pi -e …` changes the files it is given.
    const changesFiles =
      /^(?:perl|ruby)$/.test(name) &&
      args.some(({ text }) => /^-[a-zA-Z0-9]*i/.test(text));
    return worst([
      given.some(printsDownload) ? deny(RUNS_DOWNLOAD) : null,
      namesOwnFolder(args, context)
        ? ask("can change newcode's own settings, such as what it may do")
        : null,
      changesFiles
        ? assessWrites(
            args.filter(
              ({ text }, index) =>
                !text.startsWith("-") &&
                !code.test(args[index - 1]?.text ?? ""),
            ),
            context,
          )
        : null,
      assessCodeText(given.map(({ text }) => text).join("\n")),
    ]);
  }
  const options = parseOptions(args, { values, stopsAtOperand: true });
  if (name.startsWith("python") && valuesOf(options, "m").length > 0) {
    return null;
  }
  const [first, second] = options.operands;
  const file = name === "deno" && first?.text === "run" ? second : first;
  if (file === FROM_INPUT) {
    return ask(UNKNOWN);
  }
  return file === undefined || isStdin(file)
    ? assessCodeInput(context)
    : assessScriptFile(file, context);
}
