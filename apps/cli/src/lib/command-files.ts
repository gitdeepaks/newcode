import { homedir } from "node:os";
import {
  type FileProblem,
  type LoadedCommand,
  loadCommands,
  renderCommand,
} from "newcode-ai/client";
import { useSyncExternalStore } from "react";
import { toast } from "../components/toast";
import { getConfigRoot, getDataRoot } from "./config-paths";
import { builtInNames } from "./prompt-commands";
import { workspaceRoot } from "./workspace-root";

export type CommandFiles = {
  commands: readonly LoadedCommand[];
  problems: readonly FileProblem[];
};

/** Problems named in one notice. The menu lists them all. */
const NAMED_PROBLEMS = 3;

let current: CommandFiles = { commands: [], problems: [] };
let reads = 0;
const listeners = new Set<() => void>();

/** Reads the user's Command Files again, and says what is newly wrong. */
export async function refreshCommandFiles(): Promise<void> {
  reads += 1;
  const read = reads;
  const files = await loadCommands({ userDir: getConfigRoot(), builtInNames });
  // A later read has newer files.
  if (read !== reads) {
    return;
  }
  const known = new Set(current.problems.map(describeProblem));
  current = files;
  for (const listener of listeners) {
    listener();
  }
  const added = files.problems.filter(
    (problem) => !known.has(describeProblem(problem)),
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

/** The message to send, or what to tell the user. From the file as it is now. */
export async function renderCommandFile(
  name: string,
  args: string,
): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  await refreshCommandFiles();
  const command = current.commands.find((each) => each.name === name);
  if (command === undefined) {
    const problem = current.problems.find(({ file }) => file === `${name}.md`);
    return {
      ok: false,
      message:
        problem === undefined
          ? `${name}.md is gone.`
          : describeProblem(problem),
    };
  }
  const rendered = await renderCommand(command, args, {
    workspaceRoot,
    home: homedir(),
    ownDirs: [getConfigRoot(), getDataRoot()],
  });
  return rendered.ok
    ? rendered
    : { ok: false, message: `${name}.md: ${rendered.error.message}` };
}

export const describeProblem = ({ file, message }: FileProblem) =>
  `${file}: ${message}`;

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
