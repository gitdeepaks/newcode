import path from "node:path";
import {
  assessInterpreter,
  assessScriptFile,
  assessShell,
  FROM_INPUT,
  SHELLS,
} from "./code-commands";
import { COMMANDS } from "./known-commands";
import {
  type Args,
  expandBraces,
  hasExactly,
  type Options,
  parseOptions,
  putUnknown,
  valuesOf,
} from "./options";
import {
  plain,
  readShell,
  type ShellCommand,
  type ShellScript,
  type ShellWord,
} from "./read-shell";
import { onlyReads } from "./reads-only";
import {
  ask,
  assessWrite,
  type Context,
  deny,
  isFolder,
  type Place,
  pathsOf,
  type Risk,
  UNKNOWN,
  worst,
} from "./risk";
import { assessPrintedFiles, assessPrintedInput } from "./secret-commands";
import { type Earlier, fillIn, isSet, withoutPrefix } from "./variables";

export { assessChangedFile, type Place, type Risk } from "./risk";

/**
 * What newcode knows about commands that destroy something, can't be undone,
 * or reach past the project. Anything it doesn't know runs (ADR-0016).
 */

/** One command of a script, as a rule sees it. */
export type AssessedCommand = {
  text: string;
  /** The commands it starts in turn: `rm x` for `env A=1 rm x`. */
  startsToo: string[];
  risk: Risk | null;
  /** Prints a file that may hold a secret, which the sandbox doesn't stop. */
  secret: Risk | null;
  /**
   * Whether its text says all of what it does, so that the same text later
   * means the same. Not so with a variable, code in its input, or a folder
   * other than the Workspace's root.
   */
  isExact: boolean;
  /**
   * Known to only read: its words are all of it, it writes no file and
   * starts no other command. See `reads-only.ts`.
   */
  readsOnly: boolean;
  /** Whether the command is git. */
  isGit: boolean;
  /**
   * Why it may do something else than its words say. In another folder, git
   * goes by the settings of whatever repository it finds; and a variable such
   * as `PATH` can change which program runs, or how.
   */
  unsure: "git-elsewhere" | "sets-variable" | null;
};

const MAX_DEPTH = 10;

/** How much may be worked out for one script. It takes less than a second. */
const MAX_WORK = 200_000;

/** The longest command that the user can be shown in full. */
const MAX_EXACT_CHARS = 500;

/** Every command in a script, or null if it can't be read. */
export function assessScript(
  script: string,
  place: Place,
  { sandboxed }: { sandboxed: boolean },
): AssessedCommand[] | null {
  const context: Context = {
    ...place,
    sandboxed,
    folders: [place.root],
    everywhere: [place.root],
    earlier: [],
    input: null,
    depth: 0,
    budget: { left: MAX_WORK },
    seen: nothingSeen(),
    assessWords,
    assessNested,
  };
  const assessed = assessIn(script, context);
  // What was left out because of the limit could have been the worst of it.
  return assessed === null || context.budget.left <= 0
    ? null
    : assessed.commands;
}

const nothingSeen = (): Context["seen"] => ({
  startsToo: [],
  secret: null,
  isOpen: false,
  goesTo: null,
});

/** With words of the reader's own: what a `for` or a function is called. */
const isHeader = ({ words }: ShellCommand) =>
  words[0]?.text === "for" || words[0]?.text === "function";

/** After these, the same text may do something else. */
const CHANGES_MEANING =
  /^(?:function|for|alias|unalias|export|declare|typeset|local|readonly|unset|read|mapfile|readarray|getopts|source|\.|eval|enable|hash|shopt)$/;

function changesMeaning({ words }: Earlier): boolean {
  const [first, second] = withoutPrefix(words);
  return (
    (words[0] !== undefined && isAssignment(words[0])) ||
    (first !== undefined &&
      (CHANGES_MEANING.test(first.text) ||
        (first.text === "printf" && second?.text.startsWith("-v") === true) ||
        (first.text === "git" &&
          /^(?:config|remote)$/.test(second?.text ?? ""))))
  );
}

function assessIn(script: string, context: Context) {
  const read = context.depth > MAX_DEPTH ? null : readShell(script);
  if (read === null) {
    return null;
  }
  const first = assessAll(read, context);
  // What is in a loop or a function can run in a folder that comes later.
  return read.commands.some(
    ({ isDeferred, words }) => isDeferred || words[0]?.text === "trap",
  )
    ? assessAll(read, { ...context, everywhere: first.everywhere })
    : first;
}

/**
 * In `D=a x="$(b)"`, bash sets `D` before it runs `b`, which is read first.
 * So what `b` sees includes the variables of the command that it is in.
 */
const settingsAround = (
  { shells }: ShellCommand,
  after: readonly ShellCommand[],
): Earlier[] =>
  after
    .filter((other) => other.shells.length < shells.length)
    .map(({ words }) => words.filter(isAssignment))
    .filter((words) => words.length > 0)
    .map((words) => ({ ...SETTINGS, words, isCertain: false }));

/** What isn't a command of the script, but sets variables like one. */
const SETTINGS = {
  writesTo: [],
  input: null,
  isFed: false,
  runsLater: false,
  isCertain: true,
};

/** Whether what a command sets can be seen by another, in a subshell or not. */
const isAround = (other: ShellCommand, { shells }: ShellCommand) =>
  other.shells.every((shell, index) => shell === shells[index]);

/** Whether a command surely ran before a later one, and set what it says. */
const isCertain = (other: ShellCommand, command: ShellCommand) =>
  (other.list === command.list || !(other.isMaybe || other.isDeferred)) &&
  // If a file can't be opened, nothing is set.
  other.writesTo.length === 0 &&
  other.readsFrom.length === 0 &&
  isAround(other, command);

/**
 * Whether a `cd` surely leaves the script in the root, if it was there. The
 * folders it is followed to aren't enough: by the names it was given, bash
 * can be somewhere else after `..`, and a `cd` that fails moves nothing.
 */
function goesToRoot(
  [name, ...args]: Args,
  folders: readonly (string | null)[],
  { root }: Context,
): boolean {
  return (
    name?.text === "cd" &&
    args.length === 1 &&
    args.every(
      ({ text, isFixed, isPattern }) =>
        isFixed && !isPattern && !text.split("/").includes(".."),
    ) &&
    folders.every((folder) => folder === root)
  );
}

/**
 * Whether the variable of a `for` can matter to a program: those that commands
 * were given can, and so can the ones bash goes by in a script, all in capitals.
 */
const isForScriptOnly = (name: string, { env }: Context) =>
  /^[a-z_][a-z0-9_]*$/.test(name) && !Object.hasOwn(env, name);

function assessAll(
  { commands: read, maySetAny }: ShellScript,
  context: Context,
) {
  const whereabouts = trackFolders(context);
  let mayLeaveRoot = false;
  let setsVariable = maySetAny;
  const commands = read.flatMap(
    (command, index): Omit<AssessedCommand, "unsure">[] => {
      const seen = nothingSeen();
      const { input, isInputFixed, words } = command;
      const runsLater = command.isDeferred || words[0]?.text === "trap";
      const here: Context = {
        ...context,
        folders: whereabouts.of(command),
        input:
          input === null
            ? null
            : {
                text: input,
                raw: `"${input}"`,
                isFixed: isInputFixed,
                isPattern: false,
                splits: false,
              },
        seen,
        earlier: [
          ...context.earlier,
          ...(runsLater ? read : read.slice(0, index)).flatMap(
            (other, at): Earlier[] =>
              other === command
                ? []
                : [
                    {
                      words: other.words,
                      writesTo: other.writesTo,
                      input: other.input,
                      isFed: other.isFed,
                      runsLater: other.isDeferred,
                      isCertain: at < index && isCertain(other, command),
                    },
                  ],
          ),
          ...settingsAround(command, read.slice(index + 1)),
        ],
      };
      if (isHeader(command)) {
        const [kind, name] = command.words;
        setsVariable ||=
          kind?.text === "for" && !isForScriptOnly(name?.text ?? "", context);
        return [];
      }
      const risk = worst([
        assessWords(command.words, here),
        ...command.writesTo.map((target) =>
          forEachVariant([target], here, ([file]) =>
            file === undefined ? null : assessWrite(file, here),
          ),
        ),
        command.readsFrom.some((file) => showsVariables(file, here))
          ? ask(SHOWS_VARIABLES)
          : null,
      ]);
      // Not in the text of the command, so nor is what a rule could allow.
      const secretInput = printedInput(command, here);
      if (seen.goesTo !== null) {
        whereabouts.move(command, seen.goesTo, here);
      }
      const text = printCommand(command);
      const isInRoot = here.folders.every((folder) => folder === context.root);
      mayLeaveRoot ||=
        !isInRoot ||
        (seen.goesTo !== null &&
          !goesToRoot(command.words, seen.goesTo, context));
      return [
        {
          text,
          startsToo: seen.startsToo,
          risk,
          secret: seen.secret ?? secretInput,
          isExact:
            secretInput === null &&
            isInRoot &&
            !command.isFed &&
            !seen.isOpen &&
            input === null &&
            !here.earlier.some(changesMeaning) &&
            [...command.words, ...command.writesTo].every(
              ({ isFixed }) => isFixed,
            ) &&
            text.length <= MAX_EXACT_CHARS &&
            !/\p{C}/u.test(text),
          readsOnly:
            // Each command looked at adds two names of itself to the list (see
            // `assessCommand`): more are other commands that it starts.
            seen.startsToo.length <= 2 &&
            !seen.isOpen &&
            command.readsFrom.every(({ isFixed }) => isFixed) &&
            command.writesTo.every(
              ({ text, isFixed }) => isFixed && text === "/dev/null",
            ) &&
            command.words.every(({ isFixed }) => isFixed) &&
            onlyReads(command.words),
          isGit: command.words[0]?.text === "git",
        },
      ];
    },
  );
  return {
    commands: commands.map((command) => ({
      ...command,
      unsure: setsVariable
        ? ("sets-variable" as const)
        : command.isGit && mayLeaveRoot
          ? ("git-elsewhere" as const)
          : null,
    })),
    goesTo: whereabouts.end(),
    everywhere: whereabouts.everywhere(),
  };
}

/** A secret file that a command gets with `<`. */
function printedInput(
  { readsFrom }: ShellCommand,
  context: Context,
): Risk | null {
  if (context.sandboxed || readsFrom.length === 0) {
    return null;
  }
  const variants = fillIn(readsFrom, context);
  return variants === null
    ? ask(TOO_COMPLEX)
    : worst(variants.map((files) => assessPrintedInput(files, context)));
}

const TOO_COMPLEX = "is too complex for newcode to read";

function forEachVariant(
  words: Args,
  context: Context,
  assess: (words: Args) => Risk | null,
): Risk | null {
  const variants = fillIn(words, context);
  if (variants === null && /^(?:echo|printf)$/.test(words[0]?.text ?? "")) {
    return null;
  }
  return variants === null ? ask(TOO_COMPLEX) : worst(variants.map(assess));
}

const SHOWS_VARIABLES = "shows the variables of other programs";

/** `/proc/1/environ`, also from inside that folder. */
function showsVariables({ text }: ShellWord, { earlier }: Context): boolean {
  return (
    /^\/proc\/.*\/(?:env|[^/]*[*?[][^/]*$)/.test(text) ||
    (/^(?:\.\/)?env/.test(text) &&
      earlier.some(({ words }) =>
        words.some((word) => word.text.startsWith("/proc/")),
      ))
  );
}

// Folders ---------------------------------------------------------------------

const MAX_FOLDERS = 64;

const union = (...lists: readonly (readonly string[])[]) => [
  ...new Set(lists.flat()),
];

/**
 * Follows a script's `cd`s. Where one may not have worked, or may not have
 * run, the script may be in the old folder or in the new one.
 */
function trackFolders({ root, folders: start, everywhere, budget }: Context) {
  type Where = {
    /** The list that `now` is about. */
    list: number;
    /** For a command that runs only if the one before it worked. */
    now: readonly string[];
    /** For any other. */
    later: readonly string[];
  };
  const outermost: Where = { list: 0, now: start, later: start };
  const inSubshells = new Map<number, Where>();
  let hasMoved = false;
  let visited = union(start, everywhere);

  function whereIs({ shells, list }: ShellCommand): Where {
    let where = outermost;
    for (const shell of shells) {
      let inner = inSubshells.get(shell);
      if (inner === undefined) {
        const folders = foldersIn(where, list);
        inner = { list, now: folders, later: folders };
        inSubshells.set(shell, inner);
      }
      where = inner;
    }
    where.now = foldersIn(where, list);
    where.list = list;
    return where;
  }
  /** In another list, the last `cd` may not have worked. */
  const foldersIn = (where: Where, list: number) =>
    where.list === list ? where.now : where.later;

  /** Each `cd` that may fail doubles them, so there has to be an end. */
  function limited(folders: readonly string[]) {
    if (folders.length > MAX_FOLDERS) {
      budget.left = 0;
    }
    return folders.slice(0, MAX_FOLDERS);
  }

  return {
    of(command: ShellCommand): readonly string[] {
      const where = whereIs(command);
      return command.isDeferred ? union(where.now, everywhere) : where.now;
    },
    move(
      command: ShellCommand,
      targets: readonly (string | null)[],
      { earlier }: Context,
    ) {
      const where = whereIs(command);
      const known = targets.filter((target) => target !== null);
      const isKnown = known.length === targets.length;
      // Only bash knows where: go by every folder the script has been in.
      const next = limited(
        isKnown ? known : union(known, [root], where.now, where.later),
      );
      const isCertain =
        !command.isMaybe &&
        isPlain(command) &&
        !earlier.some(movesFolders) &&
        known.length === 1 &&
        isKnown &&
        known.every(isFolder);
      where.later = isCertain
        ? next
        : limited(union(where.later, where.now, next));
      where.now = next;
      visited = limited(union(visited, next));
      hasMoved ||= where === outermost;
    },
    /** Where the script leaves whoever runs it in place, if elsewhere. */
    end: () => (hasMoved ? [...outermost.later] : null),
    everywhere: () => visited,
  };
}

/** A `cd` that can only fail if there is no such folder. */
const isPlain = ({ words, writesTo, readsFrom, input }: ShellCommand) =>
  writesTo.length === 0 &&
  readsFrom.length === 0 &&
  input === null &&
  !words.some((word) => isAssignment(word) || /^-./.test(word.text));

/** After these, the folder that is there now may be gone. */
const movesFolders = ({ words }: Earlier) =>
  words.some(({ text }) =>
    /^(?:mv|rm|rmdir|ln|unlink|find|git|tar|unzip|rsync)$/i.test(
      path.basename(text),
    ),
  );

// Printing --------------------------------------------------------------------

/** On one line, quoted so that two different commands never look the same. */
function printCommand({ words, writesTo }: ShellCommand): string {
  return [
    ...words.map(printWord),
    ...writesTo.map((target) => `> ${printWord(target)}`),
  ].join(" ");
}

function printWord({ text, raw, isFixed, isPattern }: ShellWord): string {
  if (!isFixed || isPattern) {
    return raw;
  }
  return /^[\w@%+=:,./~-]+$/.test(text)
    ? text
    : `'${text.replaceAll("'", "'\\''")}'`;
}

// One command -----------------------------------------------------------------

const isAssignment = ({ raw }: ShellWord) => /^\w+\+?=/.test(raw);

/** Variables that hold a command, which another program then runs. */
const HOLDS_COMMAND =
  /^(?:GIT_(?:SSH_COMMAND|SSH|EDITOR|SEQUENCE_EDITOR|PAGER|EXTERNAL_DIFF|ASKPASS)|EDITOR|VISUAL|PAGER|PROMPT_COMMAND)\+?=([\s\S]*)$/;

/** Settings for git that don't come from its own files. */
const GIVES_GIT_SETTINGS =
  /^GIT_CONFIG(?:_(?:COUNT|KEY_\d+|VALUE_\d+|GLOBAL|SYSTEM|PARAMETERS))?\+?=(?!(?:\/dev\/null)?$)/;

/** Bash runs what is in these, or the file that they name. */
const RUNS_BY_ITSELF =
  /^(?:PS4\+?=[\s\S]*(?:\$\(|`|\uE000|\uE001)|BASH_ENV\+?=.)/;

export function assessAssignments(words: Args, context: Context): Risk | null {
  return worst(
    words.map(({ text }) => {
      if (GIVES_GIT_SETTINGS.test(text)) {
        return ask("can make git run other commands");
      }
      if (RUNS_BY_ITSELF.test(text)) {
        return ask(UNKNOWN);
      }
      const command = HOLDS_COMMAND.exec(text)?.[1];
      return command === undefined
        ? null
        : context.assessNested(command, context);
    }),
  );
}

function assessWords(all: Args, context: Context): Risk | null {
  const start = all.findIndex((word) => !isAssignment(word));
  const assignments = start === -1 ? all : all.slice(0, start);
  const inner = withSettings(assignments, context);
  return worst([
    assessAssignments(assignments, context),
    start === -1
      ? null
      : forEachVariant(all.slice(start), context, (words) =>
          assessCommand(expandBraces(words), inner),
        ),
  ]);
}

/** For a command with variables of its own: `A=1 command`. */
const withSettings = (settings: Args, context: Context): Context =>
  settings.length === 0
    ? context
    : {
        ...context,
        earlier: [...context.earlier, { ...SETTINGS, words: settings }],
      };

function assessCommand(words: Args, context: Context): Risk | null {
  const [first, ...args] = words;
  if (first === undefined) {
    return null;
  }
  const name = nameOf(first, context);
  if (name === null) {
    return ask(UNKNOWN);
  }
  const shown = args.filter((word) => word !== FROM_INPUT).map(printWord);
  context.seen.startsToo.push(
    [name, ...shown].join(" "),
    [printWord(first), ...shown].join(" "),
  );
  if (!context.sandboxed) {
    context.seen.secret ??= assessPrintedFiles(name, args, context);
  }
  const risk = worst([
    args.some((word) => showsVariables(word, context))
      ? ask(SHOWS_VARIABLES)
      : null,
    first.text.includes("/") ? assessScriptFile(first, context) : null,
    assessNamed(name, args, context),
  ]);
  if (first.text !== name) {
    // `/usr/bin/cd` is a program, which can't move the script.
    context.seen.goesTo = null;
  }
  return risk;
}

/** Commands of the shell itself, which can run `cd` in place. */
const IN_PLACE = /^(?:command|builtin|time)$/;

function assessNamed(name: string, args: Args, context: Context): Risk | null {
  if (name === "env") {
    const risk = assessEnv(args, context);
    context.seen.goesTo = null;
    return risk;
  }
  const wrapper = ownEntry(WRAPPERS, name);
  if (wrapper !== undefined) {
    const options = parseOptions(args, { ...wrapper, stopsAtOperand: true });
    if (options.hasUnknown) {
      return ask(UNKNOWN);
    }
    if (name === "command" && hasExactly(options, "v V")) {
      return null;
    }
    const words = options.operands.slice(wrapper.skips ?? 0);
    const risk =
      name === "xargs"
        ? assessXargs(words, options, context)
        : assessWords(words, context);
    if (!IN_PLACE.test(name)) {
      context.seen.goesTo = null;
    }
    return risk;
  }
  if (SHELLS.has(name)) {
    return assessShell(args, context);
  }
  const code = assessInterpreter(name, args, context);
  if (code !== undefined) {
    return code;
  }
  if (/^(?:export|declare|typeset|local|readonly)$/.test(name)) {
    return assessAssignments(args, context);
  }
  if (name.startsWith("mkfs")) {
    return deny("formats a disk");
  }
  const [verb] = parseOptions(args).operands;
  return TAKES_VERB.test(name) && verb !== undefined && !verb.isFixed
    ? ask(UNKNOWN)
    : (ownEntry(COMMANDS, name)?.(args, context) ?? null);
}

/** What these do depends on their first argument. */
const TAKES_VERB =
  /^(?:docker|podman|docker-compose|cargo|gem|npm|pnpm|yarn|bun|gh|prisma|drizzle-kit)$/;

/** Its command gets more words, or other ones, from its input. */
function assessXargs(
  words: Args,
  options: Options,
  context: Context,
): Risk | null {
  context.seen.isOpen = true;
  if (words.length === 0) {
    return null;
  }
  const [marker] = valuesOf(options, "I J");
  return marker === undefined
    ? assessWords([...words, FROM_INPUT], context)
    : assessWords(putUnknown(words, marker.text), context);
}

const GNU_NAME =
  /^g(rm|rmdir|unlink|shred|truncate|sed|find|xargs|env|cp|mv|ln|dd|tee|tar|install|chmod|chown|chgrp|kill|nice|nohup|stdbuf|time|timeout)$/;

/** The program a word starts, if that is known. */
function nameOf(word: ShellWord, { earlier }: Context): string | null {
  if (word.isPattern) {
    return null;
  }
  if (word.isFixed) {
    // macOS finds `RM` too. Homebrew calls GNU's programs `grm` and the like.
    return path.basename(word.text).toLowerCase().replace(GNU_NAME, "$1");
  }
  // `HOME` is a folder, unless the script made it something else.
  const [, rest] =
    /^\$\{?HOME\}?\/(?:[^$`]*\/)?([^$`/]+)$/.exec(word.text) ?? [];
  return rest === undefined || isSet("HOME", earlier)
    ? null
    : rest.toLowerCase();
}

/** A command can be called `constructor`, which every object has. */
const ownEntry = <T>(table: Record<string, T>, name: string) =>
  Object.hasOwn(table, name) ? table[name] : undefined;

function assessNested(
  script: string,
  context: Context,
  isInPlace = false,
): Risk | null {
  const assessed = assessIn(plain(script), {
    ...context,
    // Another shell only gets the variables that are exported.
    earlier: isInPlace
      ? context.earlier
      : context.earlier.map((command) => ({ ...command, isCertain: false })),
    depth: context.depth + 1,
  });
  if (assessed === null) {
    return ask(TOO_COMPLEX);
  }
  const { seen } = context;
  for (const { text, startsToo, isExact, secret } of assessed.commands) {
    seen.secret ??= secret;
    seen.startsToo.push(text, ...startsToo);
    seen.isOpen ||= !isExact;
  }
  if (isInPlace) {
    seen.goesTo = assessed.goesTo;
  }
  return worst(assessed.commands.map(({ risk }) => risk));
}

// Commands that run the one in their arguments --------------------------------

type Wrapper = {
  values?: string;
  flags?: string;
  /** How many arguments come before the command. */
  skips?: number;
};

const TIME: Wrapper = {
  values: "o f output format",
  flags: "a h l p q v append portability quiet verbose",
};
const TIMEOUT: Wrapper = {
  values: "k s kill-after signal",
  flags: "f p v foreground preserve-status verbose",
  skips: 1,
};

/** With an option that isn't here, it isn't known which word is the command. */
const WRAPPERS: Record<string, Wrapper | undefined> = {
  command: { flags: "p v V" },
  builtin: {},
  exec: { values: "a", flags: "c l" },
  nohup: {},
  setsid: { flags: "c f w ctty fork wait" },
  time: TIME,
  nice: { values: "n adjustment", flags: "0 1 2 3 4 5 6 7 8 9" },
  ionice: { values: "c n class classdata", flags: "t ignore" },
  caffeinate: { values: "t w", flags: "d i m s u" },
  stdbuf: { values: "i o e input output error" },
  timeout: TIMEOUT,
  xargs: {
    values:
      "I J R S n P L s d E a max-args max-procs max-lines max-chars delimiter arg-file",
    flags: "0 o p r t x null no-run-if-empty verbose interactive exit open-tty",
  },
  busybox: {},
  toybox: {},
};

function assessEnv(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, {
    values: "u C P S unset chdir split-string",
    flags: "i 0 v ignore-environment null debug",
    stopsAtOperand: true,
  });
  if (options.hasUnknown) {
    return ask(UNKNOWN);
  }
  const rest = options.operands.filter(
    ({ text }, index) => index > 0 || text !== "-",
  );
  const [script] = valuesOf(options, "S split-string");
  if (script !== undefined) {
    // It has rules of its own for quotes, comments and variables.
    return !script.isFixed || /["'\\#$]/.test(script.text)
      ? ask(UNKNOWN)
      : assessEnv(
          [
            ...script.text
              .split(/\s+/)
              .filter(Boolean)
              .map((text) => ({ ...script, text, raw: text })),
            ...rest,
          ],
          context,
        );
  }
  const [folder] = valuesOf(options, "C chdir");
  // Here quotes make no difference: `env 'A=1' rm x` sets `A`.
  const start = rest.findIndex(({ text }) => !text.includes("="));
  const settings = start === -1 ? rest : rest.slice(0, start);
  return worst([
    assessAssignments(settings, context),
    start === -1
      ? null
      : assessWords(rest.slice(start), {
          ...withSettings(settings, context),
          folders:
            folder === undefined ? context.folders : pathsOf(folder, context),
        }),
  ]);
}
