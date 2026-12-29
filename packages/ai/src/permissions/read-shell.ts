/**
 * Finds the commands in a bash script without running it, so that a rule sees
 * `rm` in `ls && rm -rf x`, in `$(rm -rf x)` and inside a loop.
 *
 * It only finds what is written down. A command held in a variable, or built
 * at run time, comes back as a word with `isFixed: false`.
 */

export type ShellWord = {
  /**
   * Its value: without quotes and escapes, with `$…` left as written. In one
   * that isn't fixed, a `$` that only stands for itself is kept apart; see
   * `plain`.
   */
  text: string;
  /** As written. */
  raw: string;
  /** False if bash puts something else in its place, as for `$DIR`. */
  isFixed: boolean;
  /** Has a wildcard or a brace list that bash will fill in. */
  isPattern: boolean;
  /** Has a `$…` outside quotes, which bash may make several words of. */
  splits: boolean;
  /** For `name=(a b)`, what is in the list. */
  items?: readonly ShellWord[];
};

/** Stand for a `$` and a `` ` `` that were quoted, next to others that weren't. */
const QUOTED_DOLLAR = "\uE000";
const QUOTED_TICK = "\uE001";

const keepApart = (text: string) =>
  text.replaceAll("$", QUOTED_DOLLAR).replaceAll("`", QUOTED_TICK);

/** The text as a program gets it, once bash has filled in the rest. */
export const plain = (text: string) =>
  text.replaceAll(QUOTED_DOLLAR, "$").replaceAll(QUOTED_TICK, "`");

export type ShellCommand = {
  words: ShellWord[];
  /** Files it writes to with `>` and the like. */
  writesTo: ShellWord[];
  /** Files it reads with `<`. */
  readsFrom: ShellWord[];
  /** Its input, from `<<` or `<<<`. Null when the script doesn't say. */
  input: string | null;
  /** False if bash changes something in that input first. */
  isInputFixed: boolean;
  /** Its input comes from a file or another command. */
  isFed: boolean;
  /**
   * The subshells it runs in, outermost first. A `cd` in one doesn't move the
   * commands outside it.
   */
  shells: readonly number[];
  /** It follows `&&`, so it runs only if the command before it worked. */
  isAfterSuccess: boolean;
  /**
   * The `a && b && c` it is in: what comes before it there ran and worked. A
   * command in a subshell starts in the one around it.
   */
  list: number;
  /** It may not run, or only in a subshell that we can't tell. */
  isMaybe: boolean;
  /** In a loop or a function: it may run later than where it is written. */
  isDeferred: boolean;
};

const MAX_LENGTH = 100_000;
const MAX_DEPTH = 30;
/** Each is compared with those before it. */
const MAX_COMMANDS = 1000;

/** Words that come before a command and aren't one. */
const KEYWORDS = new Set([
  "time",
  "if",
  "then",
  "elif",
  "else",
  "fi",
  "while",
  "until",
  "do",
  "done",
  "!",
  "{",
  "}",
]);

type Closer = "fi" | "done" | "}";

/** A command after a `[` in its text, for when bash sums it up. */
function hidesCommand(text: string): boolean {
  const from = text.indexOf("[");
  return from !== -1 && /\$\(|`/.test(text.slice(from));
}

/**
 * Whether a variable is in a subscript, as in `a[$b]`. Split first, because one
 * pattern for all of it would start over at every bracket of a long word.
 */
function fillsSubscript(raw: string): boolean {
  return raw.split(/[\]@*]/).some((part) => {
    const start = part.search(/\w\[/);
    return start !== -1 && part.includes("$", start);
  });
}

/**
 * Whether there is a subscript with a command in it, which bash runs when a
 * sum uses the variable, even if it was quoted where it is written.
 */
function hidesInSubscript(script: string): boolean {
  let isInside = false;
  for (let at = 0; at < script.length; at += 1) {
    const char = script.charAt(at);
    if (char === "]" || char === "\n") {
      isInside = false;
    } else if (char === "[") {
      isInside ||= /\w/.test(script.charAt(at - 1));
    } else if (
      isInside &&
      (char === "`" || (char === "$" && script[at + 1] === "("))
    ) {
      return true;
    }
  }
  return false;
}

/** These do sums with a subscript in a name they are given. */
const TAKES_NAMES =
  /^(?:let|declare|typeset|local|readonly|export|read|unset|mapfile|readarray|getopts)$/;

function doesSum({ words }: ShellCommand): boolean {
  return words.some(
    ({ text }, index) =>
      TAKES_NAMES.test(text) ||
      (/^(?:printf|test|\[)$/.test(text) &&
        words.slice(index).some((word) => word.text.startsWith("-v"))),
  );
}

class UnreadableError extends Error {}

type Heredoc = {
  command: ShellCommand;
  /** Not so for `3<<`, which some other command may read. */
  isInput: boolean;
  end: string;
  stripsTabs: boolean;
  isQuoted: boolean;
};

/** What the readers of one script share. */
type Script = {
  found: ShellCommand[];
  shellCount: number;
  listCount: number;
  /** Whether it does sums, and whether it quotes a command in a subscript. */
  hasSum: boolean;
  hidesCommand: boolean;
  /** Whether it sets a variable in `${name:=…}` or `{name}>file`. */
  assigns: boolean;
  /** Whether it quotes a command, and puts a variable in a subscript. */
  quotesCommand: boolean;
  fillsSubscript: boolean;
};

/** Where in the script a reader starts. */
type Position = Pick<
  ShellCommand,
  "shells" | "isFed" | "isMaybe" | "isAfterSuccess" | "isDeferred" | "list"
>;

/** A script that could be read. */
export type ShellScript = {
  /** In order. */
  commands: ShellCommand[];
  /**
   * Something in it that isn't a command may set a variable, of any name: a
   * sum, `${name:=…}` or `{name}>file`.
   */
  maySetAny: boolean;
};

/**
 * Null if this isn't bash we can read. What bash could read in two ways isn't
 * read either: a wrong guess hides a command.
 */
export function readShell(script: string): ShellScript | null {
  if (
    script.length > MAX_LENGTH ||
    /[\uE000\uE001]/.test(script) ||
    hidesInSubscript(script)
  ) {
    return null;
  }
  try {
    const shared: Script = {
      found: [],
      shellCount: 0,
      listCount: 0,
      hasSum: false,
      assigns: false,
      hidesCommand: false,
      quotesCommand: false,
      fillsSubscript: false,
    };
    const start = {
      shells: [],
      isFed: false,
      isMaybe: false,
      isAfterSuccess: false,
      isDeferred: false,
      list: 0,
    };
    readNested(script, shared, start, 0);
    const { found } = shared;
    const hidesCommand =
      shared.hidesCommand || (shared.quotesCommand && shared.fillsSubscript);
    const isUnclear = hidesCommand && (shared.hasSum || found.some(doesSum));
    return isUnclear || found.length > MAX_COMMANDS
      ? null
      : { commands: found, maySetAny: shared.hasSum || shared.assigns };
  } catch (error) {
    if (error instanceof UnreadableError) {
      return null;
    }
    throw error;
  }
}

/** Reads `source` from its start, adding every command in it to `found`. */
function createReader(
  source: string,
  shared: Script,
  start: Position,
  depth: number,
) {
  const { found } = shared;
  let pos = 0;
  let heredocs: Heredoc[] = [];
  /** Where the command being read is. Commands inside its words start here. */
  let here = start;

  function fail(): never {
    throw new UnreadableError();
  }

  function inSubshell(position: Position): Position {
    shared.shellCount += 1;
    return { ...position, shells: [...position.shells, shared.shellCount] };
  }

  function newList(): number {
    shared.listCount += 1;
    return shared.listCount;
  }

  const peek = (text: string) => source.startsWith(text, pos);
  const isAtEnd = () => pos >= source.length;

  function skipSpaces() {
    for (;;) {
      if (peek("\\\n")) {
        pos += 2;
      } else if (source[pos] === " " || source[pos] === "\t") {
        pos += 1;
      } else {
        return;
      }
    }
  }

  function skipBlank() {
    for (;;) {
      skipSpaces();
      if (source[pos] === "\n") {
        readNewline();
      } else if (source[pos] === "#") {
        skipComment();
      } else {
        return;
      }
    }
  }

  function skipComment() {
    while (!isAtEnd() && source[pos] !== "\n") {
      pos += 1;
    }
  }

  function readLine(): string {
    const end = source.indexOf("\n", pos);
    const line = source.slice(pos, end === -1 ? undefined : end);
    pos = end === -1 ? source.length : end + 1;
    return line;
  }

  /** The bodies of here-documents start after the line that names them. */
  function readNewline() {
    pos += 1;
    const waiting = heredocs;
    heredocs = [];
    const before = found.length;
    for (const heredoc of waiting) {
      const { command, isInput, end, stripsTabs, isQuoted } = heredoc;
      const lines: string[] = [];
      while (!isAtEnd()) {
        let raw = readLine();
        // Bash joins the lines before it looks for the end.
        while (!isQuoted && /(?<!\\)(?:\\\\)*\\$/.test(raw) && !isAtEnd()) {
          raw = raw.slice(0, -1) + readLine();
        }
        const line = stripsTabs ? raw.replace(/^\t+/, "") : raw;
        if (line === end) {
          break;
        }
        lines.push(line);
      }
      const body = lines.join("\n");
      const { text, isFixed } = isQuoted
        ? { text: body, isFixed: true }
        : readExpansions(body, shared, inSubshell(here), depth + 1);
      const since = found.slice(found.indexOf(command) + 1, before);
      if (found.length > before && since.some(({ isFed }) => !isFed)) {
        // Its commands run before those that were read already.
        fail();
      }
      if (isInput) {
        command.input = isFixed ? plain(text) : text;
        command.isInputFixed = isFixed;
      }
    }
  }

  /**
   * Reads commands up to what ends them: `)` for a subshell, `;;` or `esac`
   * for a branch of `case`, the end of the source otherwise.
   */
  function readCommands(
    until: "end" | ")" | "branch",
    level: number,
    position: Position = here,
  ) {
    // Whose here-document it is would depend on the version of bash.
    if (level > MAX_DEPTH || (until === ")" && heredocs.length > 0)) {
      fail();
    }
    const outer = here;
    /** Where the commands of this list are, whatever joins them. */
    let base = position;
    here = position;
    let command: ShellCommand | null = null;
    /** Its words are data: the list of a `for`. */
    let isHeader = false;
    /** After `|`, `&&` or `||`: a new line doesn't end the list. */
    let isWaiting = false;
    /** After `||` or `!`, a later `&&` doesn't say what worked. */
    let isEither = false;
    /** The blocks this list is in: what ends them, and what they go back to. */
    const blocks: {
      closer: Closer;
      base: Position;
      from: number;
      /** Where the list around it starts in `found`. */
      listFrom: number;
      /** A `for` or the like, before its `do`. */
      awaitsBody: boolean;
      isFunction: boolean;
    }[] = [];
    /** Right after a block: where in `found` its commands start. */
    let closedAt: number | null = null;
    /** Whether that block was a function's body. */
    let closedFunction = false;
    /** Where in `found` the commands since the last `;` start. */
    let listFrom = found.length;
    /** After `name()`: the block that comes next is its body. */
    let isBody = false;
    /** The number before `<` or `>`. */
    let fileNumber: string | null = null;

    function current(): ShellCommand {
      command ??= {
        words: [],
        writesTo: [],
        readsFrom: [],
        input: null,
        isInputFixed: true,
        ...here,
      };
      return command;
    }
    function finish() {
      if (command !== null) {
        // The list of a `for` is kept, as it says what its variable will be.
        if (isHeader) {
          command.words.unshift(literal("for"));
        }
        const [first, ...more] = command.words;
        const takesInput =
          command.isFed ||
          command.input !== null ||
          heredocs.some((heredoc) => heredoc.command === command);
        if (first?.text === "exec" && more.length === 0 && takesInput) {
          base = { ...base, isFed: true };
        }
        found.push(command);
      }
      command = null;
      isHeader = false;
    }
    function open(closer: Closer, isLoop: boolean, isMaybe = isLoop) {
      blocks.push({
        closer,
        base,
        from: found.length,
        listFrom,
        awaitsBody: isLoop,
        isFunction: isBody,
      });
      listFrom = found.length;
      const { isAfterSuccess } = here;
      base = {
        ...here,
        isAfterSuccess: false,
        isMaybe: here.isMaybe || isMaybe || isBody,
        isDeferred: here.isDeferred || isLoop || isBody,
      };
      here = { ...base, isAfterSuccess };
      isBody = false;
    }
    function close(closer: Closer) {
      const block = blocks.pop();
      if (block?.closer !== closer) {
        fail();
      }
      base = block.base;
      here = { ...base, isAfterSuccess: false, list: newList() };
      closedAt = block.from;
      listFrom = block.listFrom;
      closedFunction = block.isFunction;
    }
    /** `name() …`: what it does is read as if it ran here. */
    function startFunction(name: ShellWord) {
      command = null;
      found.push({ ...current(), words: [literal("function"), name] });
      command = null;
      isBody = true;
    }
    /** At `;`, or the end of a line. */
    function startNext() {
      isEither = false;
      here = { ...base, isAfterSuccess: false, list: newList() };
      listFrom = found.length;
    }
    /**
     * At `|` or `&`: what came before runs in a subshell of its own. For `|`
     * that is one command or block, for `&` all since the last `;`.
     */
    function isolate(from: number | null) {
      const { length } = base.shells;
      const [shell = 0] = inSubshell(base).shells.slice(length);
      const own = command === null ? [] : [command];
      for (const each of [...found.slice(from ?? found.length), ...own]) {
        each.shells = [
          ...each.shells.slice(0, length),
          shell,
          ...each.shells.slice(length),
        ];
      }
    }
    /** `do`, or the `{` that some write instead. */
    function startBody(word: string) {
      const block = blocks.at(-1);
      if (block !== undefined) {
        block.awaitsBody = false;
        block.closer = word === "{" ? "}" : block.closer;
      }
    }
    function leave() {
      if (blocks.length > 0 || isBody) {
        fail();
      }
      here = outer;
    }

    for (;;) {
      skipSpaces();
      if (isAtEnd()) {
        finish();
        leave();
        return until === "end" ? undefined : fail();
      }
      const char = source[pos];
      const isStart = command === null;
      const wasWaiting: boolean = isWaiting;
      isWaiting = false;
      const block: number | null = closedAt;
      const number: string | null = fileNumber;
      fileNumber = null;

      if (char === "\n") {
        isWaiting = wasWaiting;
        if (!isWaiting) {
          finish();
          startNext();
          closedAt = null;
        }
        readNewline();
      } else if (char === "#") {
        isWaiting = wasWaiting;
        skipComment();
      } else if (char === ")") {
        finish();
        leave();
        return until === ")" && heredocs.length === 0 ? undefined : fail();
      } else if (char === "(") {
        if ((isStart || isHeader) && peek("((")) {
          if (isBody) {
            fail();
          }
          skipArithmetic();
          // `for ((…)) do` needs no `;`.
          command = null;
          isHeader = false;
        } else if (isStart) {
          pos += 1;
          const from = found.length;
          const inside = inSubshell(here);
          readCommands(")", level + 1, {
            ...inside,
            isMaybe: inside.isMaybe || isBody,
            isDeferred: inside.isDeferred || isBody,
          });
          closedFunction = isBody;
          isBody = false;
          closedAt = from;
          pos += 1;
        } else {
          pos += 1;
          skipSpaces();
          const [name, ...others] = current().words;
          if (source[pos] !== ")" || name === undefined || others.length > 0) {
            fail();
          }
          pos += 1;
          startFunction(name);
        }
      } else if (char === ";") {
        finish();
        closedAt = null;
        if (peek(";;") || peek(";&")) {
          leave();
          return until === "branch" ? undefined : fail();
        }
        startNext();
        pos += 1;
      } else if (peek("&>")) {
        pos += peek("&>>") ? 3 : 2;
        skipSpaces();
        const command = current();
        command.isDeferred ||= block !== null && closedFunction;
        command.writesTo.push(readWord(level));
      } else if (peek("&&")) {
        // After a block it isn't known which of its commands ran.
        const isAfterSuccess = command !== null && block === null && !isEither;
        finish();
        closedAt = null;
        const list = isAfterSuccess ? here.list : newList();
        here = { ...base, isAfterSuccess, list, isMaybe: true };
        isWaiting = true;
        pos += 2;
      } else if (peek("||")) {
        finish();
        closedAt = null;
        here = {
          ...base,
          isAfterSuccess: false,
          list: newList(),
          isMaybe: true,
        };
        isEither = true;
        isWaiting = true;
        pos += 2;
      } else if (char === "&") {
        isolate(listFrom);
        finish();
        closedAt = null;
        startNext();
        pos += 1;
      } else if (char === "|") {
        isolate(closedAt);
        finish();
        closedAt = null;
        here = { ...inSubshell(here), isFed: true };
        isWaiting = true;
        pos += peek("|&") ? 2 : 1;
      } else if ((char === "<" || char === ">") && source[pos + 1] !== "(") {
        const command = current();
        // A function's own redirects open when it is called.
        command.isDeferred ||= block !== null && closedFunction;
        readRedirect(command, level, number);
        // `{ …; } < file` is the input of all that is in it.
        if (char === "<" && block !== null) {
          for (const each of found.slice(block)) {
            each.isFed = true;
          }
        }
      } else {
        const wordStart = pos;
        const word = readWord(level);
        const next = source[pos];
        const isFileNumber =
          /^\d+$/.test(word.raw) && (next === "<" || next === ">");
        if (isFileNumber) {
          fileNumber = word.raw;
          continue;
        }
        // `{name}>file` puts a number into the variable.
        shared.assigns ||=
          /^\{[^{},]+\}$/.test(word.raw) && /[<>]/.test(next ?? "");
        const isBare = word.raw === word.text;
        const top = blocks.at(-1);
        closedAt = null;
        if (
          isBody &&
          !(isBare && /^(?:if|while|until|for|select|case|\{)$/.test(word.raw))
        ) {
          fail();
        }
        if (
          isHeader &&
          isBare &&
          current().words.length === 1 &&
          /^(?:do|\{)$/.test(word.raw)
        ) {
          // `for x do`, without a list. In a list, `do` is a word like others.
          finish();
          startBody(word.raw);
        } else if (!isStart || !isBare) {
          current().words.push(word);
        } else if (top?.awaitsBody && /^(?:do|\{)$/.test(word.raw)) {
          startBody(word.raw);
        } else if (KEYWORDS.has(word.raw)) {
          // The command comes next.
          switch (word.raw) {
            case "if":
              open("fi", false, true);
              break;
            case "while":
            case "until":
              open("done", true);
              break;
            case "{":
              open("}", false);
              break;
            case "fi":
            case "done":
            case "}":
              close(word.raw);
              break;
            case "time":
              skipTimeFlags();
              break;
            case "!":
              isEither = true;
          }
        } else if (word.raw === "coproc") {
          fail();
        } else if (word.raw === "for" || word.raw === "select") {
          // Its list is read before the loop, and once.
          const header = current();
          // An answer that isn't in the list leaves the variable empty.
          header.isMaybe ||= word.raw === "select";
          open("done", true);
          isHeader = true;
        } else if (word.raw === "function") {
          skipSpaces();
          const name = readWord(level);
          skipSpaces();
          if (peek("()")) {
            pos += 2;
          }
          startFunction(name);
        } else if (word.raw === "case") {
          open("}", false, true);
          readCase(level);
          close("}");
        } else if (word.raw === "esac") {
          pos = wordStart;
          leave();
          return until === "branch" ? undefined : fail();
        } else if (word.raw === "[[") {
          skipCondition(level);
        } else {
          current().words.push(word);
        }
      }
    }
  }

  function skipTimeFlags() {
    for (;;) {
      skipSpaces();
      const flag = /^(?:-p|--)(?=\s)/.exec(source.slice(pos, pos + 3));
      if (flag === null) {
        return;
      }
      pos += flag[0].length;
    }
  }

  /** `case x in a|b) …;; esac`, from after `case`. */
  function readCase(level: number) {
    skipSpaces();
    readWord(level);
    skipBlank();
    if (readWord(level).raw !== "in") {
      fail();
    }
    for (;;) {
      skipBlank();
      if (/^esac(?![\w-])/.test(source.slice(pos, pos + 5))) {
        pos += 4;
        return;
      }
      if (source[pos] === "(") {
        pos += 1;
      }
      for (;;) {
        skipSpaces();
        readWord(level);
        skipSpaces();
        const next = source[pos];
        pos += 1;
        if (next === ")") {
          break;
        }
        if (next !== "|") {
          fail();
        }
      }
      // Only one of the branches runs.
      readCommands("branch", level + 1, {
        ...here,
        isAfterSuccess: false,
        list: newList(),
      });
      const end = [";;&", ";;", ";&"].find(peek);
      pos += end === undefined ? 0 : end.length;
    }
  }

  /** `[[ … ]]`, where `<`, `&&` and the like compare instead. */
  function skipCondition(level: number) {
    const start = pos;
    for (;;) {
      skipBlank();
      if (isAtEnd()) {
        fail();
      }
      const isSubstitution = peek("<(") || peek(">(");
      if (!isSubstitution && /[()<>|&;]/.test(source.charAt(pos))) {
        pos += 1;
        continue;
      }
      const { raw } = readWord(level);
      if (raw === "]]") {
        // Wherever it is: also where a pattern seems to be, as in `!(a -eq b)`.
        const text = source.slice(start, pos).replaceAll("\\\n", "");
        shared.assigns ||= /-(?:eq|ne|lt|le|gt|ge|v)(?!\w)/.test(text);
        return;
      }
      if (raw === "=~" || (source[pos] === "(" && /[?*+@!]$/.test(raw))) {
        skipRegex(level);
      }
      // These do sums with what they compare.
      shared.hasSum ||= /^-(?:eq|ne|lt|le|gt|ge|v)$/.test(raw);
    }
  }

  /** What follows `=~`, or `@(a|b)`: between its brackets, anything goes. */
  function skipRegex(level: number) {
    skipSpaces();
    let open = 0;
    for (;;) {
      const char = source.charAt(pos);
      if (char === "" || char === "\n") {
        fail();
      }
      if (open === 0 && /\s/.test(char)) {
        return;
      }
      if (open === 0 && /[;&<>)]/.test(char)) {
        fail();
      }
      if (/[\s()|;&<>]/.test(char)) {
        open += char === "(" ? 1 : char === ")" ? -1 : 0;
        pos += 1;
      } else {
        readWord(level);
      }
    }
  }

  /**
   * `((…))`: a sum. Anything else that starts this way, such as a subshell
   * in a subshell, isn't read. Nor are quotes, which could hide its end.
   */
  function skipArithmetic() {
    shared.hasSum = true;
    pos += 2;
    let open = 2;
    while (open > 0) {
      const char = source[pos];
      if (char === undefined || /[`'"\\]/.test(char) || peek("$(")) {
        fail();
      }
      if (open === 1 && char !== ")") {
        fail();
      }
      open += char === "(" ? 1 : char === ")" ? -1 : 0;
      pos += 1;
    }
  }

  function readRedirect(
    command: ShellCommand,
    level: number,
    fileNumber: string | null,
  ) {
    const operator = ["<<<", "<<-", "<<", "<>", "<&", "<", ">>", ">&", ">|"]
      .concat(">")
      .find(peek);
    if (operator === undefined) {
      fail();
    }
    pos += operator.length;
    skipSpaces();
    const word = readWord(level);
    const isInput = fileNumber === null || Number(fileNumber) === 0;
    const isHere = operator.startsWith("<<");
    if (operator.startsWith("<") && isInput) {
      const hasHere =
        command.input !== null ||
        heredocs.some((heredoc) => heredoc.command === command);
      // Which of the two it reads is hard to say.
      if (hasHere || (isHere && command.readsFrom.length > 0)) {
        fail();
      }
    }
    if (isHere && !isInput) {
      // What reads from `3<<<` isn't known.
      command.isFed = true;
    }
    switch (operator) {
      case "<<<":
        if (isInput) {
          command.input = word.text;
          command.isInputFixed = word.isFixed;
        }
        return;
      case "<<":
      case "<<-":
        if (!word.isFixed) {
          fail();
        }
        // Bash takes the tabs off the end's name too, if it is quoted.
        if (operator === "<<-" && word.text.startsWith("\t")) {
          fail();
        }
        heredocs.push({
          command,
          isInput,
          end: word.text,
          stripsTabs: operator === "<<-",
          isQuoted: word.raw !== word.text,
        });
        return;
      case "<":
      case "<&":
        command.isFed = true;
        command.readsFrom.push(word);
        return;
      case ">&":
        // `2>&1` writes to no file.
        if (/^(?:\d+-?|-)$/.test(word.raw)) {
          return;
        }
    }
    command.writesTo.push(word);
  }

  /** Reads one word, and the commands inside it. */
  function readWord(level: number): ShellWord {
    if (level > MAX_DEPTH) {
      fail();
    }
    const start = pos;
    let text = "";
    let isFixed = true;
    let isPattern = false;
    let splits = false;
    let items: ShellWord[] | undefined;

    while (!isAtEnd()) {
      const char = source.charAt(pos);
      const from = pos;
      if (peek("<(") || peek(">(")) {
        pos += 2;
        readCommands(")", level + 1, inSubshell(here));
        pos += 1;
        text += source.slice(from, pos);
        isFixed = false;
      } else if (/[\s;&|<>()]/.test(char)) {
        // `list=(a b)` is one word.
        if (char !== "(" || !/^\w+\+?=$/.test(source.slice(start, pos))) {
          break;
        }
        pos += 1;
        if (heredocs.length > 0) {
          fail();
        }
        items = [];
        for (skipBlank(); source[pos] !== ")"; skipBlank()) {
          if (isAtEnd()) {
            fail();
          }
          items.push(readWord(level + 1));
        }
        pos += 1;
        text += source.slice(from, pos);
        isFixed = false;
      } else if (char === "\\") {
        // It joins two lines into one word, which could be any word.
        if (source[pos + 1] === "\n") {
          fail();
        }
        text += keepApart(source[pos + 1] ?? "");
        pos += 2;
      } else if (char === "'") {
        const end = source.indexOf("'", pos + 1);
        if (end === -1) {
          fail();
        }
        text += keepApart(source.slice(pos + 1, end));
        pos = end + 1;
      } else if (char === '"' || peek('$"')) {
        pos += char === '"' ? 1 : 2;
        const quoted = readQuoted('"', level);
        text += quoted.text;
        isFixed &&= quoted.isFixed;
      } else if (peek("$'")) {
        const end = /^\$'((?:[^'\\]|\\[\s\S])*)'/.exec(source.slice(pos));
        if (end === null) {
          fail();
        }
        const spelled = spellOut(end[1] ?? "");
        isFixed &&= spelled !== null;
        // It can spell `$(` in another way.
        shared.hidesCommand ||= spelled === null;
        text += keepApart(spelled ?? end[1] ?? "");
        pos += end[0].length;
      } else if (char === "$" || char === "`") {
        const isExpanded = readExpansion(level);
        isFixed &&= !isExpanded;
        splits ||= isExpanded;
        text += isExpanded
          ? expansion(from)
          : keepApart(source.slice(from, pos));
      } else {
        isPattern ||= /[*?[{]/.test(char);
        text += char;
        pos += 1;
      }
    }

    if (pos === start) {
      fail();
    }
    const raw = source.slice(start, pos);
    // What isn't quoted has been read as a command already.
    if (/['\\]/.test(raw)) {
      shared.hidesCommand ||= hidesCommand(raw);
      shared.quotesCommand ||= /\$\(|`/.test(raw);
    }
    shared.fillsSubscript ||= fillsSubscript(raw);
    return {
      text: isFixed ? plain(text) : text,
      raw,
      isFixed,
      splits,
      ...(items === undefined ? {} : { items }),
      // These are commands and keywords by themselves.
      isPattern: isPattern && raw !== "[" && raw !== "{" && raw !== "[[",
    };
  }

  /** What stands between double quotes, or a whole here-document. */
  function readQuoted(until: '"' | null, level: number) {
    let text = "";
    let isFixed = true;
    for (;;) {
      const char = source[pos];
      if (char === undefined) {
        return until === null ? { text, isFixed } : fail();
      }
      if (char === until) {
        pos += 1;
        return { text, isFixed };
      }
      if (char === "\\") {
        const next = source[pos + 1] ?? "";
        // In a here-document, a quote isn't special.
        const isEscaped = (until === null ? /[$`\\]/ : /[$`"\\]/).test(next);
        text += next === "\n" ? "" : keepApart(isEscaped ? next : `\\${next}`);
        pos += 2;
      } else if (char === "$" || char === "`") {
        const from = pos;
        const isExpanded = readExpansion(level);
        isFixed &&= !isExpanded;
        text += isExpanded
          ? expansion(from)
          : keepApart(source.slice(from, pos));
      } else {
        text += char;
        pos += 1;
      }
    }
  }

  /** What was just read, written so that it says the same next to other text. */
  function expansion(from: number): string {
    const written = source.slice(from, pos);
    if (/^(?:\$\(\s*pwd\s*\)|`pwd`)$/.test(written)) {
      return `\${PWD}`;
    }
    // In `"$a"b` the quotes say where the name ends, and they are left out.
    return written.replace(
      /^\$(\d|[A-Za-z_]\w*)/,
      (_, name: string) => `\${${name}}`,
    );
  }

  /** Reads `$x`, `${x}`, `$(…)`, `$((…))` or `` `…` ``. False for a lone `$`. */
  function readExpansion(level: number): boolean {
    // `${ command; }`, since bash 5.3.
    if (/^\$\{[\s|]/.test(source.slice(pos, pos + 3))) {
      fail();
    }
    if (source[pos] === "`") {
      const inner = /^`((?:[^`\\]|\\[\s\S])*)`/.exec(source.slice(pos));
      if (inner === null) {
        fail();
      }
      // In double quotes bash drops this backslash, elsewhere it doesn't.
      if (inner[0].includes('\\"')) {
        fail();
      }
      pos += inner[0].length;
      const script = (inner[1] ?? "").replace(/\\([`$\\])/g, "$1");
      readNested(script, shared, inSubshell(here), depth + level + 1);
      return true;
    }
    // `$[…]` is a sum too, in the way it was once written.
    if (peek("$\\\n") || peek("$[")) {
      fail();
    }
    if (peek("$((")) {
      pos += 1;
      skipArithmetic();
      return true;
    }
    if (peek("$(")) {
      pos += 2;
      readCommands(")", level + 1, inSubshell(here));
      pos += 1;
      return true;
    }
    const withDefault = DEFAULT_VALUE.exec(source.slice(pos));
    if (withDefault !== null) {
      shared.assigns ||= /^\$\{\w+:?=/.test(withDefault[0]);
      pos += withDefault[0].length;
      return true;
    }
    if (peek("${")) {
      const end = source.indexOf("}", pos);
      const inner = end === -1 ? fail() : source.slice(pos + 2, end);
      // `${x:-$(…)}` and quotes inside are rare, and hard to read right.
      // `${x@P}` runs the commands in a variable.
      if (/[`$'"\\{]|[<>]\(|@\w$/.test(inner.replace(/^\$/, ""))) {
        fail();
      }
      // `${a:b:1}` and `${a[b]}` do sums with `b`.
      shared.hasSum ||=
        /^[^[]*\[(?![@*\d]+\]|$)/.test(inner) ||
        /^(?:\w+|[@*])(?:\[[@*\d]+\])?:[^-=+?]/.test(inner) ||
        // `${!a}` is the variable that `a` names.
        inner.startsWith("!");
      shared.assigns ||= inner.includes("=");
      pos = end + 1;
      return true;
    }
    const name = /^\$(?:\w+|[?!$#@*-])/.exec(source.slice(pos, pos + 200));
    pos += name === null ? 1 : name[0].length;
    return name !== null;
  }

  return {
    commands: () => readCommands("end", 0),
    expansions: () => readQuoted(null, 0),
  };
}

/** `${a:-$b/c}`: no command can be in it. */
const DEFAULT_VALUE =
  /^\$\{\w+:?[-=+](?:[^{}$`'"\\<>()]|\$\w+(?!\w)|\$\{\w+\})*\}/;

const literal = (text: string): ShellWord => ({
  text,
  raw: text,
  isFixed: true,
  isPattern: false,
  splits: false,
});

const ESCAPES: Record<string, string | undefined> = {
  n: "\n",
  t: "\t",
  r: "\r",
  "\\": "\\",
  "'": "'",
  '"': '"',
};

/** What `$'…'` stands for. Null with the escapes that spell by number. */
function spellOut(text: string): string | null {
  let isKnown = true;
  const spelled = text.replace(/\\([\s\S])/g, (written, letter: string) => {
    const meant = ESCAPES[letter];
    isKnown &&= meant !== undefined;
    return meant ?? written;
  });
  return isKnown ? spelled : null;
}

function readNested(
  source: string,
  shared: Script,
  start: Position,
  depth: number,
) {
  if (depth > MAX_DEPTH) {
    throw new UnreadableError();
  }
  createReader(source, shared, start, depth).commands();
}

function readExpansions(
  source: string,
  shared: Script,
  start: Position,
  depth: number,
): { text: string; isFixed: boolean } {
  if (depth > MAX_DEPTH) {
    throw new UnreadableError();
  }
  return createReader(source, shared, start, depth).expansions();
}
