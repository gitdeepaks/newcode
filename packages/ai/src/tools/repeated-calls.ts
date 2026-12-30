import type { Checkpoints } from "../checkpoints/checkpoints";
import { assessScript } from "../permissions/command-risk";
import { bashInput, isToolName, type ToolName, taskOutput } from "./specs";

/** From this many same calls on, the model is told. */
const WARN_FROM = 3;

/** What of a call's output has to be the same again for it to be a repeat. */
type Compared = (output: unknown) => string;

/** All of it. A file that the user saved meanwhile shows in it, for example. */
const exact: Compared = (output) => canonical(output);

/** ripgrep gives the files in any order. */
const inAnyOrder: Compared = (output) => canonical(output, { list: sorted });

/** All of it, but where newcode saved a long output. */
const read: Compared = (output) => canonical(output, { text: withoutSavedTo });

/**
 * What a program printed, but how long it took. Tests that run at once print
 * their lines in any order.
 */
const printed: Compared = (output) =>
  canonical(output, {
    text: (text) =>
      sorted(
        withoutSavedTo(text)
          .replace(
            /\b\d+(\.\d+)?\s?(ms|s|secs?|seconds?|m|mins?|minutes?)\b/g,
            "",
          )
          .split("\n"),
      ).join("\n"),
  });

/** Only how it ended: the report is worded anew each time. */
const outcome: Compared = (output) =>
  taskOutput.safeParse(output).data?.outcome ?? "";

/**
 * How each tool's calls are compared. A new tool has to be added here. `null`
 * is for one that is there to look again.
 */
const COMPARED = {
  read_file: exact,
  write_file: exact,
  delete_file: exact,
  edit_file: exact,
  multi_edit: exact,
  apply_patch: exact,
  list_directory: exact,
  glob: exact,
  grep: inAnyOrder,
  git_status: exact,
  git_diff: exact,
  git_commit: printed,
  git_push: printed,
  diagnostics: exact,
  // Unless the command waits, or only reads: see `comparedBy`.
  bash: printed,
  bash_output: null,
  todo_write: exact,
  question: exact,
  task: outcome,
} satisfies Record<ToolName, Compared | null>;

type LastCall = {
  /** How many times in a row it was made, this one included. */
  times: number;
  /** How many changes to files were known once it was done. */
  changes: number;
  /** A hash of what is compared of its result. */
  result: string;
};

/**
 * Notices when an agent makes the same call again and again, and tells it so in
 * the call's result. It never stops one.
 *
 * Keep one for each agent, for as long as it works: a Subagent counts its own.
 * Each Turn starts from zero, and so does a call once a file changed that
 * `/undo` has on record.
 */
export type RepeatedCalls = {
  /**
   * Runs a call. From the third same one on, its output has a `repeatWarning`,
   * which `modelOutputFor` gives the model, or its error's text ends with it.
   * No tool's output schema has that field: any output can get it.
   */
  watch(
    name: string,
    input: unknown,
    run: () => Promise<unknown>,
  ): Promise<unknown>;
};

export function createRepeatedCalls({
  workspaceRoot,
  checkpoints,
}: {
  workspaceRoot: string;
  checkpoints: Pick<Checkpoints, "knownChanges">;
}): RepeatedCalls {
  let turnId = "";
  const lastCalls = new Map<string, LastCall>();

  /** Counts a call that is done, and says which time in a row it was. */
  function count(name: string, input: unknown, result: string): number {
    const key = `${name} ${canonical(input)}`;
    const last = lastCalls.get(key);
    const call = {
      changes: checkpoints.knownChanges().count,
      result: Bun.hash(result).toString(),
    };
    const isRepeat =
      last !== undefined &&
      last.changes === call.changes &&
      last.result === call.result;
    const times = isRepeat ? last.times + 1 : 1;
    lastCalls.set(key, { ...call, times });
    return times;
  }

  return {
    async watch(name, input, run) {
      const startedIn = checkpoints.knownChanges().turnId;
      if (startedIn !== turnId) {
        turnId = startedIn;
        lastCalls.clear();
      }
      /** A stopped Turn's call can end in the next one, and isn't its. */
      const timesWith = (result: string) =>
        checkpoints.knownChanges().turnId === startedIn
          ? count(name, input, result)
          : 1;
      const compared = comparedBy(name, input, workspaceRoot);
      if (compared === null) {
        return run();
      }

      let output: unknown;
      try {
        output = await run();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const times = timesWith(`Error: ${message}`);
        throw times < WARN_FROM
          ? error
          : new Error(`${message}\n\n${warning(times)}`, { cause: error });
      }
      const times = timesWith(compared(output));
      return times < WARN_FROM || typeof output !== "object"
        ? output
        : { ...output, repeatWarning: warning(times) };
    },
  };
}

/** An error's text is on the user's screen too, so it says who it is for. */
const warning = (times: number) =>
  `Note from newcode to the agent: this same call was made ${times} times in this turn, and newcode knows of no file that changed in between. You are repeating yourself. Use the result you have, or try something else.`;

function comparedBy(
  name: string,
  input: unknown,
  root: string,
): Compared | null {
  if (!isToolName(name)) {
    return exact;
  }
  const script = name === "bash" && bashInput.safeParse(input).data?.command;
  if (!script) {
    return COMPARED[name];
  }
  // Asking again after a wait is how a script follows what runs elsewhere.
  if (/(^|[;&|({\n]|\b(do|then|else)\s)\s*sleep\s/.test(script)) {
    return null;
  }
  // What it shows is what there is: a duration in a file isn't how long the
  // command took.
  return onlyReads(script, root) ? read : COMPARED.bash;
}

/** Whether all of a script is known to only read. */
function onlyReads(script: string, root: string): boolean {
  const place = { root, home: null, tempDirs: [], ownDirs: [], env: {} };
  const commands = assessScript(script, place, { sandboxed: true });
  return (
    commands?.every(({ readsOnly, unsure }) => readsOnly && unsure === null) ??
    false
  );
}

const withoutSavedTo = (text: string) =>
  text.replace(/newcode-output-\w+/g, "");

const sorted = <T>(list: readonly T[]): T[] =>
  list
    .map((item) => ({ item, key: JSON.stringify(item) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ item }) => item);

/**
 * The same text for the same value, whatever the order of its keys, at every
 * level. `text` and `list` say what of a string or a list counts.
 */
function canonical(
  value: unknown,
  {
    text = (whole) => whole,
    list = (whole) => whole,
  }: {
    text?: (text: string) => string;
    list?: (list: unknown[]) => unknown[];
  } = {},
): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (typeof nested === "string") {
      return text(nested);
    }
    if (Array.isArray(nested)) {
      return list(nested);
    }
    return typeof nested === "object" && nested !== null
      ? Object.fromEntries(
          Object.entries(nested).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : nested;
  });
}
