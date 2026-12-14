import type { Args } from "./options";
import { plain, type ShellWord } from "./read-shell";

/** Follows a script's variables, to fill them in where they are used. */

/** The variables a script starts with. */
export type Environment = Readonly<Record<string, string>>;

/** The part of another command that a command depends on. */
export type Earlier = Readonly<{
  words: Args;
  writesTo: Args;
  /** Its input, if the script says it. */
  input: string | null;
  /** Whether its input comes from another command or a file. */
  isFed: boolean;
  /** In a function or a loop: it can run after commands that come later. */
  runsLater: boolean;
  /** Whether it surely ran before, in the same shell. */
  isCertain: boolean;
}>;

export type Script = {
  /** In order. Where that says nothing, as in a loop, none is certain. */
  earlier: readonly Earlier[];
  env: Environment;
  /** Where it may be running, for `$PWD`. */
  folders: readonly string[];
  /** Every folder the script is ever in, for `$OLDPWD`. */
  everywhere: readonly string[];
  /** How much more may be worked out. A long script can't be worth more. */
  budget: { left: number };
};

/** It has no value: without quotes, bash leaves the word out. */
const UNSET = Symbol("unset");
/** A text, or null for one that only bash knows. */
type Value = string | null | typeof UNSET;
type Values = ReadonlySet<Value>;
type Lookup = (name: string) => Values;

/**
 * `$a`, `${a}`, `${a[@]}`, and `${a:-b}` with what it stands for. `$10` is
 * `$1` and a 0.
 */
const VARIABLE =
  /\$(?:(\d|[A-Za-z_]\w*|[@*])|\{(\w+|[@*])(?:\[(?:[@*]|\d+)\]|:?([-=+]|##?|%%?|\/|\^|,)((?:[^{}$`]|\$\w+|\$\{\w+\})*))?\})/g;

/** A variable by itself, such as one inside the `b` of `${a:-b}`. */
const PLAIN_VARIABLE = /\$(?:(\w+)|\{(\w+)\})/g;

/** `~` is `$HOME`, where a path starts with it. */
const withTilde = (text: string) =>
  text.replace(/^\$(?:HOME|\{HOME\})(?=\/|$)/, "~");

/** More than this can't be worth reading. */
const MAX_VARIANTS = 300;
const MAX_VALUES = 50;

/** How often a loop is followed, for variables built from one another. */
const MAX_ROUNDS = 4;

// What a script does to its variables -------------------------------------------

/** Bash gives these a value by itself. */
const SET_BY_BASH =
  /^(?:BASH\w*|PWD|OLDPWD|RANDOM|SECONDS|LINENO|E?UID|PPID|HOSTNAME|HOSTTYPE|MACHTYPE|OSTYPE|IFS|OPTARG|OPTIND|REPLY|SHELLOPTS|SHLVL|_|\d|PIPESTATUS|FUNCNAME|DIRSTACK|GROUPS|MAPFILE|COPROC|PS\d|[@*])$/;

/** With one of these, or a sum that fails, none of a line may be set. */
const MAY_FAIL = /^(?:E?UID|PPID|SHELLOPTS|BASHOPTS)\+?=|\$\(\(|:?\?/;

const ASSIGNMENT = /^(\w+)(\+?)=([\s\S]*)$/;
const DECLARES = /^(?:export|declare|typeset|local|readonly)$/;
const SETS_BY_NAME =
  /^(?:read|printf|mapfile|readarray|getopts|unset|export|declare|typeset|local|readonly)$/;

/** Without `A=1`, and `builtin` or `command`, which run what comes after. */
export function withoutPrefix(words: Args): Args {
  const start = words.findIndex(
    ({ text, raw }) =>
      !/^(?:builtin|command|-p|--)$/.test(text) && !/^\w+\+?=/.test(raw),
  );
  return start === -1 ? [] : words.slice(start);
}

/** Whether a command may set variables that its words don't name. */
function setsUnnamed(
  { words }: Earlier,
  [first, ...args]: Args = withoutPrefix(words),
): boolean {
  const name = first?.text ?? "";
  if (name === "trap") {
    // Its code can run between any two commands.
    return /[=+]|\b(?:read|unset|eval|source|printf)\b|(?:^|;)\s*\./.test(
      args[0]?.text ?? "",
    );
  }
  if (/^(?:eval|source|\.)$/.test(name)) {
    return true;
  }
  if (!SETS_BY_NAME.test(name)) {
    return false;
  }
  return args.some(({ text, raw, isFixed }) => {
    if (/^-/.test(text)) {
      // `printf -vname`, and `declare -n`, `-i` or `-u`, which change what an
      // assignment does.
      return (
        /^-\w*[va]\w/.test(text) ||
        (/^(?:declare|typeset|local)$/.test(name) && /[niulc]/.test(text))
      );
    }
    return !isFixed && !/^\w+\+?=/.test(raw) && name !== "printf";
  });
}

/** Whether a script may give a variable a value, or take it away. */
export const isSet = (variable: string, earlier: readonly Earlier[]) =>
  earlier.some((command) => {
    const { words } = command;
    const [first, , third] = words;
    return (
      (first?.text === "for" && words[1]?.text === variable) ||
      words.some(
        ({ text }) =>
          text === variable ||
          (text.startsWith(variable) &&
            /^(?:\+?=|\[)/.test(text.slice(variable.length))) ||
          text.includes(`{${variable}=`) ||
          text.includes(`{${variable}:=`),
      ) ||
      // What is in a file that it reads isn't known, and rarely matters.
      (setsUnnamed(command) &&
        (!/^(?:source|\.)$/.test(first?.text ?? "") ||
          /^\/(?:dev|proc)\//.test((third ?? words[1])?.text ?? "")))
    );
  });

/** What the variables may be after the commands before. */
function follow(script: Script): Lookup {
  const { earlier, env, folders, everywhere, budget } = script;
  const state = new Map<string, Values>();
  /** After `eval` and the like, any variable may have changed. */
  let isOpen = false;
  /** Variables that a function, a loop or a trap may change at any time. */
  const changing = new Set<string>();
  let mayAllChange = false;
  const readonlyNames = new Set<string>();

  /** The value it has without the script. */
  function initially(name: string): Values {
    const given =
      name === "PWD"
        ? folders
        : name === "OLDPWD"
          ? [...everywhere, ...folders]
          : env[name] === undefined
            ? []
            : [env[name]];
    const isUnknown = isOpen || (given.length === 0 && SET_BY_BASH.test(name));
    const values = new Set<Value>(given.filter((value) => value !== undefined));
    if (isUnknown) {
      values.add(null);
    } else if (values.size === 0) {
      values.add(UNSET);
    }
    return values;
  }
  const lookup: Lookup = (name) => state.get(name) ?? initially(name);

  function set(name: string, values: Iterable<Value>, isCertain: boolean) {
    const replaces =
      isCertain &&
      !mayAllChange &&
      !changing.has(name) &&
      !readonlyNames.has(name) &&
      !SET_BY_BASH.test(name);
    const all = new Set<Value>([
      ...(replaces ? [] : lookup(name)),
      ...values,
      ...(SET_BY_BASH.test(name) ? [null] : []),
    ]);
    budget.left -= all.size;
    state.set(
      name,
      all.size > MAX_VALUES
        ? new Set([...[...all].slice(0, MAX_VALUES), null])
        : all,
    );
  }
  /** What a word that isn't split may be. */
  function valuesOf(word: ShellWord): Value[] {
    if (word.isFixed) {
      return [word.text];
    }
    const filled = fillWords([{ ...word, splits: false }], lookup, budget);
    return (filled ?? []).length === 0
      ? [null]
      : (filled ?? []).map(([only]) =>
          only !== undefined && (only.isFixed || /^~[^$`]*$/.test(only.text))
            ? only.text
            : null,
        );
  }

  const functions = new Set(
    earlier.flatMap(({ words }) =>
      words[0]?.text === "function" ? [words[1]?.text ?? ""] : [],
    ),
  );

  function setPositional(name: string, words: Args) {
    // `--` and the options of `set` come before what it sets.
    const start = words.findIndex(({ text }) => text === "--");
    const args = words
      .slice(name === "set" && start !== -1 ? start + 1 : 0)
      .map(valuesOf);
    set("@", [null, ...args.flat()], false);
    set("*", [null, ...args.flat()], false);
    // One that has several words, or a `shift`, moves the others.
    const moves = shifts || args.some(({ length }) => length > 1);
    for (let index = 1; index <= Math.min(9, args.length); index += 1) {
      const given = args.slice(index - 1, moves ? undefined : index);
      set(`${index}`, [null, ...given.flat()], false);
    }
  }

  const shifts = earlier.some(({ words }) => words[0]?.text === "shift");

  /** With the name of the command filled in, where that says which it is. */
  function commandIn(words: Args): Args[] {
    const [first, ...args] = withoutPrefix(words);
    if (first === undefined || first.isFixed) {
      return first === undefined ? [] : [[first, ...args]];
    }
    return (fillWords([first], lookup, budget) ?? []).map((filled) => [
      ...filled,
      ...args,
    ]);
  }

  function readCommand(command: Earlier) {
    const { words, isCertain, input } = command;
    budget.left -= 1;
    const [first, second, ...more] = words;
    if (first === undefined) {
      return;
    }
    if (first.text === "for" && second !== undefined) {
      const items = more[0]?.text === "in" ? more.slice(1) : null;
      set(
        second.text,
        items === null
          ? [null, ...lookup("@")]
          : items.flatMap((item) =>
              item.isPattern ? [item.text] : [...splitOf(valuesOf(item), item)],
            ),
        // With an empty list it isn't set.
        isCertain && more.slice(1).some(({ isFixed }) => isFixed),
      );
      return;
    }
    const commands = commandIn(words);
    for (const [name, ...given] of commands) {
      if (
        name !== undefined &&
        (functions.has(name.text) || name.text === "set")
      ) {
        setPositional(name.text, given);
      }
    }
    if (commands.some((each) => setsUnnamed(command, each))) {
      isOpen = true;
      for (const [name, values] of state) {
        state.set(name, new Set([...values, null]));
      }
    }
    const isAll = words.every(({ raw }) => /^\w+\+?=/.test(raw));
    const declares =
      DECLARES.test(first.text) &&
      first.text !== "local" &&
      !words.some(({ text }) => text.startsWith("-"));
    // The others set it for another command only, or may not at all.
    const isSure =
      isCertain &&
      (isAll || declares) &&
      !words.some(({ text }) => MAY_FAIL.test(text));
    const [builtin] = withoutPrefix(words);
    const isReadonly =
      builtin?.text === "readonly" ||
      (DECLARES.test(builtin?.text ?? "") &&
        words.some(({ text }) => /^-\w*r/.test(text)));
    const isNamed = commands.some(([each]) =>
      SETS_BY_NAME.test(each?.text ?? ""),
    );

    for (const word of words) {
      const { text } = word;
      if (isReadonly) {
        readonlyNames.add(/^\w*/.exec(text)?.[0] ?? "");
      }
      const [, name, plus, value = ""] = ASSIGNMENT.exec(text) ?? [];
      if (name !== undefined) {
        const given =
          word.items === undefined
            ? valuesOf({
                ...word,
                text: withTilde(value),
                // Its own tilde counts, so it isn't quoted.
                raw: value,
              })
            : [null, ...word.items.flatMap(valuesOf)];
        set(
          name,
          plus === "" || word.items !== undefined
            ? given
            : joined(lookup(name), given),
          isSure && (plus === "" || word.items === undefined),
        );
      } else if (/^[A-Za-z_]\w*$/.test(text)) {
        // Such as `read name`.
        if (isNamed && word !== first) {
          set(
            text,
            [null, ...(input === null ? [] : [input, ...input.split(/\s+/)])],
            false,
          );
        }
      } else if (/^\w+\[/.test(text)) {
        // Such as `name[0]=value`.
        set(/^\w+/.exec(text)?.[0] ?? "", [null], false);
      }
      for (const [, target = "", other = ""] of word.isFixed
        ? []
        : text.matchAll(/\{(\w+):?=([^{}]*)\}/g)) {
        // `${a:=b}` sets it too, if it has no value yet.
        set(target, /[$`]/.test(other) ? [null] : [other], false);
      }
    }
  }

  mayAllChange = earlier.some(
    (command) =>
      setsUnnamed(command) &&
      (command.runsLater || command.words[0]?.text === "trap"),
  );
  for (const { words, runsLater } of earlier) {
    for (const { text } of runsLater ? words : []) {
      changing.add(/^\w*/.exec(text)?.[0] ?? "");
    }
  }

  // Where the order says nothing, what comes later counts too.
  const rounds = earlier.every(({ isCertain }) => isCertain) ? 1 : MAX_ROUNDS;
  let size = -1;
  for (let round = 0; round < rounds && budget.left > 0; round += 1) {
    for (const command of earlier) {
      if (budget.left > 0) {
        readCommand(command);
      }
    }
    const total = [...state.values()].reduce((sum, { size }) => sum + size, 0);
    if (total === size) {
      break;
    }
    size = total;
  }
  return lookup;
}

/** The words that each value is, unless it stood in quotes. */
const splitOf = (values: readonly Value[], { splits }: ShellWord): Value[] =>
  splits
    ? values.flatMap((value): Value[] =>
        typeof value === "string"
          ? value.split(/\s+/).filter(Boolean)
          : [value],
      )
    : [...values];

/** For `a+=b`. */
function joined(before: Values, added: readonly Value[]): Value[] {
  return [...before].flatMap((start) =>
    added.map((end): Value => {
      if (start === null || end === null) {
        return null;
      }
      return `${start === UNSET ? "" : start}${end === UNSET ? "" : end}`;
    }),
  );
}

const followed = new WeakMap<readonly Earlier[], Lookup>();

function lookupIn(script: Script): Lookup {
  const known = followed.get(script.earlier);
  if (known !== undefined) {
    return known;
  }
  const lookup = follow(script);
  followed.set(script.earlier, lookup);
  return lookup;
}

/** What a variable may be, if that is known. Without a value it is empty. */
export function textsOf(variable: string, script: Script): string[] | null {
  const values = lookupIn(script)(variable);
  if (script.budget.left <= 0) {
    return null;
  }
  const texts = [...values].map((value) => (value === UNSET ? "" : value));
  const known = texts.filter((text) => text !== null);
  return known.length === texts.length ? known : null;
}

// Filling them in -------------------------------------------------------------

/**
 * Words with their variables filled in, once for each set of values they may
 * have. A variable that only bash knows stays as it is. Null if there is too
 * much to work out.
 */
export function fillIn(words: Args, script: Script): ShellWord[][] | null {
  if (words.every(({ isFixed }) => isFixed)) {
    return [[...words]];
  }
  const lookup = lookupIn(script);
  // With another `IFS`, values are split in another way.
  const isSplitOtherwise = isSet("IFS", script.earlier);
  return fillWords(
    words,
    (name) =>
      isSplitOtherwise ? new Set([...lookup(name), null]) : lookup(name),
    script.budget,
  );
}

function fillWords(
  words: Args,
  lookup: Lookup,
  budget: Script["budget"],
): ShellWord[][] | null {
  const names = new Set(
    words
      .filter(({ isFixed }) => !isFixed)
      .flatMap(({ text }) =>
        [...text.matchAll(VARIABLE)].flatMap(
          ([, bare, braced, , other = ""]) => [
            bare ?? braced ?? "",
            ...[...other.matchAll(PLAIN_VARIABLE)].map(
              ([, one, another]) => one ?? another ?? "",
            ),
          ],
        ),
      ),
  );
  let variants: Map<string, Value>[] = [new Map()];
  for (const name of names) {
    // `HOME` stays: what it says about a path is worked out later.
    const values = lookup(name);
    const isOwnHome = name === "HOME" && values.size === 1;
    const choices = isOwnHome ? [null] : [...values];
    if (variants.length * choices.length > MAX_VARIANTS) {
      return null;
    }
    variants = variants.flatMap((variant) =>
      choices.map((choice) => new Map(variant).set(name, choice)),
    );
  }
  const length = words.reduce((sum, { text }) => sum + text.length, 0);
  budget.left -= variants.length * (words.length + length / 100);
  if (budget.left <= 0) {
    return null;
  }
  return variants.flatMap((values) =>
    [false, true].flatMap((takesDefaults) => {
      let hasDefault = false;
      const filled = words.flatMap((word) => {
        const { parts, usesDefault } = fillWord(word, values, takesDefaults);
        hasDefault ||= usesDefault;
        return parts;
      });
      return takesDefaults && !hasDefault ? [] : [filled];
    }),
  );
}

/** `${a#b}` and `${a%b}`, where `b` is just a text. */
function cut(value: string, kind: string, part: string): string | null {
  if (!/^[#%]/.test(kind) || /[*?[\]\\'"$]/.test(part)) {
    return null;
  }
  if (kind.startsWith("#")) {
    return value.startsWith(part) ? value.slice(part.length) : value;
  }
  return value.endsWith(part)
    ? value.slice(0, value.length - part.length)
    : value;
}

function fillWord(
  word: ShellWord,
  values: ReadonlyMap<string, Value>,
  takesDefaults: boolean,
): { parts: ShellWord[]; usesDefault: boolean } {
  if (word.isFixed) {
    return { parts: [word], usesDefault: false };
  }
  const around = word.text.replace(VARIABLE, "");
  let count = 0;
  let usesDefault = false;
  let hasChanged = false;
  let hasSpace = false;
  let isKnown = !/[$`]|[<>]\(/.test(around);
  const text = word.text.replace(
    VARIABLE,
    (written, bare?: string, braced?: string, kind?: string, other = "") => {
      count += 1;
      const value = values.get(bare ?? braced ?? "") ?? null;
      if (kind !== undefined && !/[-=+]/.test(kind)) {
        // A part of the value.
        const part = typeof value === "string" ? cut(value, kind, other) : null;
        hasChanged ||= part !== null;
        isKnown &&= part !== null;
        hasSpace ||= /\s/.test(part ?? "");
        return part ?? written;
      }
      const hasOther = kind !== undefined;
      if (hasOther && (takesDefaults || kind === "+" || value === UNSET)) {
        usesDefault ||= kind !== "+";
        hasChanged = true;
        const filled = withTilde(other).replace(
          PLAIN_VARIABLE,
          (inner: string, plainName?: string, inBraces?: string) => {
            const given = values.get(plainName ?? inBraces ?? "");
            return typeof given === "string" ? given : inner;
          },
        );
        isKnown &&= !filled.includes("$");
        hasSpace ||= /\s/.test(filled);
        return filled;
      }
      // Next to other text, as in `$a/b`, a value is missing more often than
      // it is meant to be empty.
      if (value === null || (value === UNSET && around !== "")) {
        isKnown = false;
        return written;
      }
      hasChanged = true;
      const given = value === UNSET ? "" : value;
      hasSpace ||= /\s/.test(given);
      return given;
    },
  );
  if (!hasChanged) {
    return { parts: [word], usesDefault };
  }
  // Which of the spaces were in quotes isn't known.
  const isMixed =
    word.splits &&
    hasSpace &&
    (/\s/.test(around) || (count > 1 && /["']/.test(word.raw)));
  const isFixed = isKnown && !isMixed;
  const toWord = (part: string): ShellWord => ({
    text: isFixed ? plain(part) : part,
    raw: isFixed ? plain(part) : word.raw,
    isFixed,
    isPattern: word.isPattern || (word.splits && /[*?[]/.test(part)),
    splits: word.splits && !isFixed,
  });
  // Without quotes, bash makes a word of each part.
  return {
    parts:
      word.splits && !isMixed
        ? text.split(/\s+/).filter(Boolean).map(toWord)
        : [toWord(text)],
    usesDefault,
  };
}
