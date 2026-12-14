import type { ShellWord } from "./read-shell";

/** The words after a command's name. */
export type Args = readonly ShellWord[];

type Given = {
  name: string;
  value: ShellWord | null;
  /** Written with two dashes. */
  isLong: boolean;
};

/**
 * A command's options, by name and without their dashes. One letter is a
 * short option. Lists are written as in `"o output"`.
 */
export type Options = {
  given: readonly Given[];
  /** What isn't an option or the value of one. */
  operands: Args;
  /** Whether there is an option that the command's lists don't name. */
  hasUnknown: boolean;
};

const namesOf = (list: string) => list.split(" ").filter(Boolean);

type Name = Pick<Given, "name" | "isLong">;

/** `--n` isn't `-n`. */
const isExactly = ({ name, isLong }: Name, full: string) =>
  name === full && isLong === full.length > 1;

/** GNU programs and git take the start of a long option for all of it. */
const isShortFor = (given: Name, full: string) =>
  isExactly(given, full) ||
  (given.isLong && full.length > 1 && full.startsWith(given.name));

/** Part of a word, such as the value in `--file=a`. */
const partOf = (word: ShellWord, text: string): ShellWord => ({
  ...word,
  text,
  raw: word.isFixed && !word.isPattern ? text : word.raw,
});

/**
 * Reads options the way programs do: `-xf a`, `-xfa`, `--file a`, `--file=a`,
 * and nothing after `--`.
 */
export function parseOptions(
  args: Args,
  {
    values = "",
    flags = "",
    stopsAtOperand = false,
  }: {
    /** Options that take a value. */
    values?: string;
    /** Options that don't, for `hasUnknown`. */
    flags?: string;
    /** For a program whose arguments are another command. */
    stopsAtOperand?: boolean;
  } = {},
): Options {
  const withValue = namesOf(values);
  const without = namesOf(flags);
  const given: Given[] = [];
  const operands: ShellWord[] = [];
  let hasUnknown = false;

  function takesValue(option: Name): boolean {
    if (withValue.some((full) => isExactly(option, full))) {
      return true;
    }
    if (without.some((full) => isExactly(option, full))) {
      return false;
    }
    const isStart = withValue.some((full) => isShortFor(option, full));
    hasUnknown ||=
      !isStart && !without.some((full) => isShortFor(option, full));
    return isStart;
  }

  let index = 0;
  while (index < args.length) {
    const word = args[index];
    index += 1;
    if (word === undefined) {
      break;
    }
    const { text } = word;
    if (text === "--") {
      operands.push(...args.slice(index));
      break;
    }
    if (!text.startsWith("-") || text === "-") {
      if (stopsAtOperand) {
        operands.push(word, ...args.slice(index));
        break;
      }
      operands.push(word);
      continue;
    }
    if (text.startsWith("--")) {
      const [, name = "", value] =
        /^--([^=]*)(?:=([\s\S]*))?$/.exec(text) ?? [];
      const isLong = true;
      const needsValue = takesValue({ name, isLong });
      if (value !== undefined) {
        given.push({ name, isLong, value: partOf(word, value) });
      } else if (needsValue) {
        given.push({ name, isLong, value: args[index] ?? null });
        index += 1;
      } else {
        given.push({ name, isLong, value: null });
      }
      continue;
    }
    for (let at = 1; at < text.length; at += 1) {
      const name = text.charAt(at);
      const isLong = false;
      if (!takesValue({ name, isLong })) {
        given.push({ name, isLong, value: null });
        continue;
      }
      const rest = text.slice(at + 1);
      if (rest !== "") {
        given.push({ name, isLong, value: partOf(word, rest) });
      } else {
        given.push({ name, isLong, value: args[index] ?? null });
        index += 1;
      }
      break;
    }
  }
  return { given, operands, hasUnknown };
}

/** Whether one of them is given, or could be meant by a shortened name. */
export function has({ given }: Options, names: string): boolean {
  return namesOf(names).some((full) =>
    given.some((option) => isShortFor(option, full)),
  );
}

/**
 * Whether one of them is given in full. For options that make a command
 * harmless, where a guess would be the wrong way round.
 */
export function hasExactly({ given }: Options, names: string): boolean {
  const all = namesOf(names);
  // `--no-dry-run` takes `-n` back.
  const isTakenBack = given.some((option) =>
    all.some((full) => full.length > 1 && isShortFor(option, `no-${full}`)),
  );
  return (
    !isTakenBack &&
    given.some((option) => all.some((full) => isExactly(option, full)))
  );
}

/** The values of these options, in order. */
export function valuesOf({ given }: Options, names: string): ShellWord[] {
  const all = namesOf(names);
  return given.flatMap((option) =>
    option.value !== null && all.some((full) => isShortFor(option, full))
      ? [option.value]
      : [],
  );
}

/** Puts `a` and `b` in place of `{a,b}`, as bash does before anything else. */
export function expandBraces(words: Args): ShellWord[] {
  const done: ShellWord[] = [];
  const waiting = [...words].reverse();
  for (let word = waiting.pop(); word !== undefined; word = waiting.pop()) {
    const list = word.isPattern
      ? /^([\s\S]*)\{([^{}]*,[^{}]*)\}([\s\S]*)$/.exec(word.text)
      : null;
    // More than this can't be worth reading.
    if (list === null || done.length + waiting.length > 500) {
      done.push(word);
      continue;
    }
    const [, before = "", items = "", after = ""] = list;
    const { isFixed, splits } = word;
    waiting.push(
      ...items
        .split(",")
        .map((item) => {
          const text = `${before}${item}${after}`;
          return {
            text,
            raw: text,
            isFixed,
            isPattern: /[*?[{]/.test(text),
            splits,
          };
        })
        .reverse(),
    );
  }
  return done;
}

/** Words in which a marker stands for something that isn't known. */
export const putUnknown = (words: Args, marker: string): ShellWord[] =>
  words.map((word) =>
    marker !== "" && word.text.includes(marker)
      ? { ...word, isFixed: false }
      : word,
  );
