import { existsSync } from "node:fs";
import path from "node:path";
import { assessCode, FROM_INPUT } from "./code-commands";
import { type Args, has, hasExactly, parseOptions, valuesOf } from "./options";
import type { ShellWord } from "./read-shell";
import {
  ask,
  askOutside,
  assessWrites,
  type Context,
  pathsOf,
  type Risk,
  UNKNOWN,
} from "./risk";
import { assessPrintedHistory } from "./secret-commands";

const DISCARDS = "discards uncommitted changes";
const REWRITES = "rewrites commits";
const OVERWRITES = "overwrites or deletes commits on the remote";
const RUNS_OTHERS = "can make git run other commands";
const LOSES_HISTORY = "deletes the history git recovers from";

/** Settings that don't make git run anything. Many others do. */
const SAFE_SETTING =
  /^(?:user|color|advice|column|log|init|safe|status|branch|push|fetch|tag|i18n)\.(?!.*(?:template|remote))|^core\.(?:quotepath|autocrlf|safecrlf|eol|longpaths|abbrev|whitespace|filemode|ignorecase|precomposeunicode|untrackedcache|preloadindex)(?:=|$)|^(?:core\.(?:pager|editor)|sequence\.editor)=(?:cat|less|true|:)?$|^commit\.gpgsign\b|^pull\.(?:rebase|ff)\b|^rebase\.auto|^merge\.(?:conflictstyle|ff)\b|^diff\.(?:renames|renamelimit|context|algorithm|colormoved|noprefix|mnemonicprefix|wserrorhighlight)\b|^http\.postbuffer\b|^gc\.auto\b/i;

/** The options of git itself, which stand before the command. */
const GIT_OPTIONS = {
  values: "C c git-dir work-tree namespace super-prefix attr-source",
  flags:
    "p P v h paginate no-pager bare version help no-replace-objects no-optional-locks no-lazy-fetch no-advice literal-pathspecs glob-pathspecs noglob-pathspecs icase-pathspecs html-path man-path info-path exec-path",
  stopsAtOperand: true,
};

/** Those of a command that take a value, where that could be misread. */
const VALUES = {
  push: "o push-option repo receive-pack exec",
  clean: "e exclude",
  checkout: "b B orphan conflict pathspec-from-file",
  restore: "s source conflict pathspec-from-file",
  switch: "c C create force-create orphan conflict",
  tag: "m F u message file local-user cleanup",
  commit:
    "m F C c t message file author date template reuse-message reedit-message fixup squash trailer cleanup",
  stash: "m message",
  rebase: "x s X exec strategy strategy-option onto",
  config: "f file blob type default comment value",
  grep: "e f A B C m",
} satisfies Record<string, string>;

const hasValues = (command: string): command is keyof typeof VALUES =>
  Object.hasOwn(VALUES, command);

export function assessGit(all: Args, context: Context): Risk | null {
  const options = parseOptions(all, GIT_OPTIONS);
  const sets = valuesOf(options, "c");
  if (
    options.hasUnknown ||
    options.given.some(
      ({ name, value }) => name === "exec-path" && value !== null,
    ) ||
    sets.some(({ text, isFixed }) => !isFixed || !SAFE_SETTING.test(text))
  ) {
    return ask(RUNS_OTHERS);
  }
  const [command, ...args] = options.operands;
  if (command === undefined) {
    return null;
  }
  if (!command.isFixed || command.isPattern) {
    return ask(UNKNOWN);
  }
  const folders = valuesOf(options, "C").reduce<readonly string[]>(
    (from, folder) => pathsOf(folder, { ...context, folders: from }),
    context.folders,
  );
  const [gitDir] = valuesOf(options, "git-dir");
  context.seen.secret ??= assessPrintedHistory(command.text, args, {
    ...context,
    folders:
      gitDir === undefined ? folders : pathsOf(gitDir, { ...context, folders }),
  });
  return assessGitCommand(command.text, args, { ...context, folders });
}

function assessGitCommand(
  command: string,
  args: Args,
  context: Context,
): Risk | null {
  const values = hasValues(command) ? VALUES[command] : "";
  const options = parseOptions(args, { values });
  const { operands } = options;
  const first = operands[0]?.text ?? "";

  switch (command) {
    case "push":
      if (hasExactly(options, "n dry-run")) {
        return null;
      }
      return has(options, "f d force force-with-lease delete mirror prune") ||
        operands.some(isForced)
        ? ask(OVERWRITES)
        : askOutside("sends commits to the remote");
    case "fetch":
      return has(options, "f force") || operands.some(isForced)
        ? ask("can overwrite commits of a branch")
        : null;
    case "diff":
    case "log":
    case "show":
    case "format-patch":
      return assessWrites(
        valuesOf(
          parseOptions(args, { values: "o output output-directory" }),
          "o output output-directory",
        ),
        context,
      );
    case "subtree":
    case "lfs":
      return first === "push"
        ? askOutside("sends commits to the remote")
        : null;
    case "send-pack":
      return ask(OVERWRITES);
    case "reset":
      return has(options, "hard merge keep") || args.includes(FROM_INPUT)
        ? ask(DISCARDS)
        : null;
    case "clean":
      return hasExactly(options, "n dry-run")
        ? null
        : ask("deletes files that git doesn't track");
    case "checkout":
      return assessCheckout(args, context);
    case "checkout-index":
    case "read-tree":
      return has(options, "f u force reset") ? ask(DISCARDS) : null;
    case "restore":
      return hasExactly(options, "S staged") && !has(options, "W worktree")
        ? null
        : ask(DISCARDS);
    case "switch":
      return has(options, "f C force discard-changes force-create")
        ? ask(DISCARDS)
        : null;
    case "branch":
      return has(options, "D M C f force") ? ask("deletes a branch") : null;
    case "tag":
      return has(options, "d f delete force") ? ask("deletes a tag") : null;
    case "stash":
      return first === "drop" || first === "clear"
        ? ask("deletes stashed changes")
        : null;
    case "mv":
      return assessWrites(operands, context);
    case "worktree":
      return first === "remove" ? ask("deletes a worktree") : null;
    case "rm":
      return has(options, "f force") && !hasExactly(options, "cached")
        ? ask("deletes files")
        : null;
    case "rebase":
      return hasExactly(options, "continue") ? null : ask(REWRITES);
    case "commit":
      return has(options, "amend") || args.includes(FROM_INPUT)
        ? ask("rewrites the last commit")
        : null;
    case "filter-branch":
    case "filter-repo":
    case "update-ref":
      return ask(REWRITES);
    case "reflog":
      return first === "expire" || first === "delete"
        ? ask(LOSES_HISTORY)
        : null;
    case "gc":
      return has(options, "prune") ? ask(LOSES_HISTORY) : null;
    case "prune":
      return hasExactly(options, "n dry-run") ? null : ask(LOSES_HISTORY);
    case "credential":
      return askOutside("uses your git sign-in");
    case "config":
      return assessConfig(args);
    case "submodule": {
      const start = args.findIndex(({ text }) => text === "foreach");
      const inner = parseOptions(args.slice(start + 1), {
        stopsAtOperand: true,
      });
      return start === -1 ? null : assessCode(inner.operands, context);
    }
    case "remote":
      return /^(?:set-url|add|rename)$/.test(first)
        ? ask("changes where git sends commits")
        : null;
    case "bisect":
      return first === "run"
        ? context.assessWords(args.slice(1), context)
        : null;
    default:
      return null;
  }
}

const isForced = ({ text }: ShellWord) => /^[+:]/.test(text);

/** It switches branches, or throws away the changes to files it is given. */
function assessCheckout(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, { values: VALUES.checkout });
  if (has(options, "f p B force patch pathspec-from-file ours theirs")) {
    return ask(DISCARDS);
  }
  if (hasExactly(options, "b orphan")) {
    return null;
  }
  const [target, ...more] = options.operands;
  if (target === undefined || (target.text === "-" && more.length === 0)) {
    return null;
  }
  const mayNameFiles =
    more.length > 0 ||
    args.some(({ text }) => text === "--") ||
    !target.isFixed ||
    /^:|[*?[]/.test(target.text) ||
    context.folders.some((folder) =>
      existsSync(path.resolve(folder, target.text)),
    );
  return mayNameFiles ? ask(DISCARDS) : null;
}

function assessConfig(args: Args): Risk | null {
  const options = parseOptions(args, { values: VALUES.config });
  const [first, ...more] = options.operands;
  const isReading =
    hasExactly(options, "l list get get-all get-regexp get-urlmatch") ||
    /^(?:get|list)$/.test(first?.text ?? "") ||
    (first?.text.includes(".") && more.length === 0 && !has(options, "unset"));
  if (first === undefined || isReading) {
    return null;
  }
  if (has(options, "global system f file")) {
    return askOutside("changes your git settings, not just the project's");
  }
  const [key, ...value] = /^(?:set|unset)$/.test(first.text)
    ? more
    : [first, ...more];
  const setting = `${key?.text ?? ""}=${value[0]?.text ?? ""}`;
  return SAFE_SETTING.test(setting) ? null : ask(RUNS_OTHERS);
}
