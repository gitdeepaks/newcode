import { homedir } from "node:os";
import { getModeConfig, type Mode } from "newcode-ai";
import {
  allowCommand,
  type CommandRunner,
  type FileProblem,
  loadCommands,
  renderCommand,
  runsCommands,
  trustOf,
} from "newcode-ai/client";
import { useSyncExternalStore } from "react";
import { toast } from "../components/toast";
import { getConfigRoot, getDataRoot } from "./config-paths";
import { builtInNames, type CommandFiles } from "./prompt-commands";
import { trustedDigests, trustFile } from "./trusted-files";
import { workspaceRoot } from "./workspace-root";

/** Problems named in one notice. The menu lists them all. */
const NAMED_PROBLEMS = 3;
const LOOK_EVERY_MS = 1000;

let current: CommandFiles = {
  commands: [],
  problems: [],
  unread: [],
  gone: [],
};
/** Every name that was listed. */
const seenNames = new Set<string>();
/** Problems that the user was told of, as long as they last. */
let told: ReadonlySet<string> = new Set();
let reads = 0;
const listeners = new Set<() => void>();

/**
 * Looks at the Command Files now and about once a second, so that a new or
 * changed one is in the menu without a restart. Returns how to stop.
 */
export function watchCommandFiles(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isStopped = false;
  async function look() {
    await refreshCommandFiles();
    if (!isStopped) {
      timer = setTimeout(look, LOOK_EVERY_MS);
      // Quitting doesn't wait for the next one.
      timer.unref();
    }
  }
  void look();
  return () => {
    isStopped = true;
    clearTimeout(timer);
  };
}

/** Reads the Command Files again, and says what is newly wrong. */
export async function refreshCommandFiles(): Promise<CommandFiles> {
  reads += 1;
  const read = reads;
  const { commands, problems, unread } = await loadCommands({
    userDir: getConfigRoot(),
    workspaceRoot,
    builtInNames,
  });
  const listed = new Set([
    ...commands.map(({ name }) => name),
    // One without `.md` is about the folder.
    ...problems.flatMap(({ file }) =>
      file.endsWith(".md") ? [file.slice(0, -".md".length)] : [],
    ),
    ...unread.map(({ name }) => name),
  ]);
  for (const name of listed) {
    seenNames.add(name);
  }
  const files: CommandFiles = {
    commands: commands.map((command) => ({
      ...command,
      trust: trustOf(command, trustedDigests(command.path)),
    })),
    problems,
    unread,
    gone: [...seenNames].filter((name) => !listed.has(name)),
  };
  // A later read has newer files. This one's caller still gets its own.
  if (read === reads && !Bun.deepEquals(files, current)) {
    const isFirst = read === 1;
    const before = new Set(current.problems.map(describeProblem));
    current = files;
    for (const listener of listeners) {
      listener();
    }
    tellProblems(files.problems, (problem) => isFirst || before.has(problem));
  } else if (read === reads) {
    tellProblems(files.problems, () => true);
  }
  return files;
}

/**
 * Says what is wrong, once. `isSettled`: a file that is only half written is
 * whole at the next look, and isn't worth a notice.
 */
function tellProblems(
  problems: readonly FileProblem[],
  isSettled: (problem: string) => boolean,
) {
  // That the user's own command is used instead is no fault to mend. The menu
  // says so.
  const worthTelling = problems.filter(({ kind }) => kind !== "hidden_by_user");
  const added = worthTelling.filter((problem) => {
    const text = describeProblem(problem);
    return !told.has(text) && isSettled(text);
  });
  told = new Set(
    worthTelling
      .map((problem) => ({ problem, text: describeProblem(problem) }))
      .filter(({ problem, text }) => told.has(text) || added.includes(problem))
      .map(({ text }) => text),
  );
  if (added.length > 0) {
    showProblems(added);
  }
}

export function useCommandFiles(): CommandFiles {
  return useSyncExternalStore(subscribe, () => current);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the agent can run commands in this mode, and so a file's too. */
export function hasBash(mode: Mode): boolean {
  const tools: readonly string[] = getModeConfig(mode).allowedTools;
  return tools.includes("bash");
}

/** Why a command wasn't sent, for the user. */
export type NotSent = { isStopped: boolean; message: string };

/** A command that the user may send, from its file as it was read once. */
export type TrustedCommandFile = {
  /** Whether it runs commands, which need a Turn and the agent's `bash`. */
  runsCommands: boolean;
  render(
    commands: CommandRunner | null,
  ): Promise<{ ok: true; text: string } | ({ ok: false } & NotSent)>;
};

/** One use of a command that runs others. */
export type CommandRun = {
  name: string;
  /** All that the user typed, to give back if it isn't sent. */
  typed: string;
  command: TrustedCommandFile;
};

/**
 * Reads a command's file as it is now, and asks about it if it has to. What
 * the user is asked about is what is sent.
 */
export async function trustCommandFile(
  name: string,
  args: string,
  ask: Parameters<typeof allowCommand>[1]["ask"],
): Promise<
  | { ok: true; command: TrustedCommandFile }
  | { ok: false; message: string }
  | "refused"
> {
  const { commands, problems } = await refreshCommandFiles();
  const command = commands.find((each) => each.name === name);
  if (command === undefined) {
    const problem = problems.find(({ file }) => file === `${name}.md`);
    return {
      ok: false,
      message:
        problem === undefined
          ? `${name}.md is gone.`
          : describeProblem(problem),
    };
  }
  const allowed = await allowCommand(command, {
    digests: trustedDigests(command.path),
    ask,
  });
  if (!allowed.ok) {
    return allowed.reason === "refused"
      ? "refused"
      : {
          ok: false,
          message: `You haven't said yes to ${command.path} as it is now, and with --yolo newcode doesn't ask. Start it without --yolo to read the file and answer.`,
        };
  }
  if (allowed.answer !== null) {
    trustFile(command, allowed.answer);
  }
  const trusted = allowed.command;
  return {
    ok: true,
    command: {
      runsCommands: runsCommands(trusted),
      async render(commands) {
        const rendered = await renderCommand(trusted, args, {
          workspaceRoot,
          home: homedir(),
          ownDirs: [getConfigRoot(), getDataRoot()],
          commands,
        });
        if (rendered.ok) {
          return rendered;
        }
        const { kind, message, hasRun } = rendered.error;
        const undo = hasRun
          ? " /undo takes back what its commands changed."
          : "";
        return {
          ok: false,
          isStopped: kind === "stopped",
          message: `${command.path}: ${message}${/[.!?]$/.test(message) ? "" : "."}${undo}`,
        };
      },
    },
  };
}

export const describeProblem = ({ path, message }: FileProblem) =>
  `${path}: ${message}`;

function showProblems(problems: readonly FileProblem[]) {
  const more = problems.length - NAMED_PROBLEMS;
  toast.warning(
    problems.length === 1
      ? "A command file can't be used"
      : `${problems.length} command files can't be used`,
    {
      id: "command-files",
      description: [
        ...problems.slice(0, NAMED_PROBLEMS).map(describeProblem),
        ...(more > 0 ? [`And ${more} more, at the end of the / menu.`] : []),
      ].join("\n"),
      duration: 9000,
    },
  );
}
