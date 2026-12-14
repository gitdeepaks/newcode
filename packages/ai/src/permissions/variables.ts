import type { Args } from "./options";
import type { ShellCommand, ShellWord } from "./read-shell";

/** What a script says about its variables. */

/** The variables a script starts with. */
export type Environment = Readonly<Record<string, string>>;

/** The part of an earlier command that later ones depend on. */
export type Earlier = Readonly<{
  words: Args;
  writesTo: ShellCommand["writesTo"];
}>;

type Settings = {
  /** The values that the script gives it. */
  values: ShellWord[];
  /** Values with other variables in them. */
  unfilled: ShellWord[];
  /** Whether it may have another value, or none. */
  isOpen: boolean;
  isSet: boolean;
};

const isOneWord = ({ isFixed, isPattern }: ShellWord) => isFixed || isPattern;

/** All that a variable may be. Which of it runs last isn't worked out. */
export function settingsOf(
  variable: string,
  earlier: readonly Earlier[],
): Settings {
  const values: ShellWord[] = [];
  const unfilled: ShellWord[] = [];
  let isSet = false;
  let isOpen = false;
  for (const { words } of earlier) {
    const [first, name, ...list] = words;
    if (first?.text === "for" && name?.text === variable) {
      isSet = true;
      const items = list[0]?.text === "in" ? list.slice(1) : [];
      values.push(...items.filter(isOneWord));
      isOpen ||= items.length === 0 || !items.every(isOneWord);
      continue;
    }
    for (const word of words) {
      if (word.text === variable || word.text.startsWith(`${variable}+=`)) {
        // Such as `read name`.
        isSet = true;
        isOpen = true;
      } else if (word.text.startsWith(`${variable}=`)) {
        isSet = true;
        const text = withTilde(word.text.slice(variable.length + 1));
        if (word.isFixed || (/^~/.test(text) && !/[$`]/.test(text))) {
          values.push({ ...word, text, raw: text, isFixed: true });
        } else {
          unfilled.push({ ...word, text });
        }
      } else if (word.text.includes(`{${variable}`)) {
        // `${a:=b}` sets it too, if it has no value yet.
        const [, set, value = ""] =
          /\{(\w+):?=([^{}$`]*)\}/.exec(word.text) ?? [];
        if (set === variable) {
          isSet = true;
          values.push({ ...word, text: value, raw: value, isFixed: true });
        }
      }
    }
  }
  return { values, unfilled, isOpen: isOpen || !isSet, isSet };
}

export const isSet = (variable: string, earlier: readonly Earlier[]) =>
  settingsOf(variable, earlier).isSet;

/** `$a`, `${a}`, and `${a:-b}` with what it stands for. */
const VARIABLE =
  /\$(?:(\w+)|\{(\w+)(?::?([-=+])((?:[^{}$`]|\$\w+|\$\{\w+\})*))?\})/g;

/** A variable by itself, such as one inside the `b` of `${a:-b}`. */
const PLAIN_VARIABLE = /\$(?:(\w+)|\{(\w+)\})/g;

/** `~` is `$HOME`, where a path starts with it. */
const withTilde = (text: string) =>
  text.replace(/^\$(?:HOME|\{HOME\})(?=\/|$)/, "~");

/** More than this can't be worth reading. */
const MAX_VARIANTS = 300;

/** How many variables can be built from one another. */
const MAX_STEPS = 5;

/**
 * Words with their variables filled in, once for each set of values they may
 * have. A variable that only bash knows stays as it is. Null if there are too
 * many.
 */
export function fillIn(
  words: Args,
  script: { earlier: readonly Earlier[]; env: Environment },
  steps = 0,
): ShellWord[][] | null {
  const { earlier, env } = script;
  const names = new Set(
    words
      .filter(({ isFixed }) => !isFixed)
      .flatMap(({ text }) =>
        [...text.matchAll(VARIABLE)].flatMap(
          ([, bare, braced, , other = ""]) => [
            bare ?? braced,
            ...[...other.matchAll(PLAIN_VARIABLE)].map(([, a, b]) => a ?? b),
          ],
        ),
      ),
  );
  // With another `IFS`, values are split in another way.
  const isSplitOtherwise = names.size > 0 && isSet("IFS", earlier);
  let variants: Map<string, string | null>[] = [new Map()];
  for (const name of names) {
    if (name === undefined) {
      continue;
    }
    const settings = settingsOf(name, earlier);
    const choices = new Set<string | null>(
      settings.values.map(({ text }) => text),
    );
    for (const word of settings.unfilled) {
      // Quoted, since an assignment isn't split into words.
      const filled =
        steps < MAX_STEPS
          ? fillIn([{ ...word, raw: `"${word.raw}"` }], script, steps + 1)
          : null;
      for (const [value] of filled ?? [[]]) {
        choices.add(value?.isFixed ? value.text : null);
      }
    }
    // `HOME` stays: what it says about a path is worked out later.
    const given = name === "HOME" ? undefined : env[name];
    if (given !== undefined) {
      choices.add(given);
    }
    const isKnown = settings.isSet ? !settings.isOpen : given !== undefined;
    if (!isKnown || isSplitOtherwise) {
      choices.add(null);
    }
    if (variants.length * choices.size > MAX_VARIANTS) {
      return null;
    }
    variants = variants.flatMap((variant) =>
      [...choices].map((choice) => new Map(variant).set(name, choice)),
    );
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

function fillWord(
  word: ShellWord,
  values: ReadonlyMap<string, string | null>,
  takesDefaults: boolean,
): { parts: ShellWord[]; usesDefault: boolean } {
  if (word.isFixed) {
    return { parts: [word], usesDefault: false };
  }
  let usesDefault = false;
  let hasChanged = false;
  let isKnown = !/[$`]|[<>]\(/.test(word.text.replace(VARIABLE, ""));
  const text = word.text.replace(
    VARIABLE,
    (written, bare?: string, braced?: string, kind?: string, other = "") => {
      const value = values.get(bare ?? braced ?? "") ?? null;
      const hasOther = kind !== undefined;
      if (hasOther && (takesDefaults || kind === "+")) {
        usesDefault ||= kind !== "+";
        hasChanged = true;
        const filled = withTilde(other).replace(
          PLAIN_VARIABLE,
          (inner: string, plain?: string, inBraces?: string) =>
            values.get(plain ?? inBraces ?? "") ?? inner,
        );
        isKnown &&= !filled.includes("$");
        return filled;
      }
      if (value === null) {
        isKnown = false;
        return written;
      }
      hasChanged = true;
      return value;
    },
  );
  if (!hasChanged) {
    return { parts: [word], usesDefault };
  }
  const toWord = (part: string): ShellWord => ({
    text: part,
    raw: isKnown ? part : word.raw,
    isFixed: isKnown,
    isPattern: word.isPattern || /[*?[]/.test(part),
  });
  // Without quotes, bash makes a word of each part.
  const isQuoted = word.raw.includes('"');
  return {
    parts: isQuoted
      ? [{ ...toWord(text), isPattern: word.isPattern }]
      : text.split(/\s+/).filter(Boolean).map(toWord),
    usesDefault,
  };
}
