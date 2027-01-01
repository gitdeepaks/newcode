import type { FileProblem, LoadedCommand } from "newcode-ai/client";
import { TRUST_MARKS } from "./trusted-files";
import { type Files, problemOf } from "./watched-files";

type PromptCommandDefinition = {
  name: string;
  description: string;
  /** Only a chat can run it. Elsewhere the user is told so. */
  inSession?: true;
};

function definePromptCommands<
  const Commands extends readonly PromptCommandDefinition[],
>(commands: Commands) {
  return commands;
}

export const promptCommands = definePromptCommands([
  {
    name: "/new",
    description: "New session",
  },
  {
    name: "/sessions",
    description: "Open sessions",
  },
  {
    name: "/rename",
    description: "Rename this session",
    inSession: true,
  },
  {
    name: "/fork",
    description: "Copy this session into a new one",
    inSession: true,
  },
  {
    name: "/export",
    description: "Save this session as Markdown (or json)",
    inSession: true,
  },
  {
    name: "/model",
    description: "Change active model",
  },
  {
    name: "/init",
    description: "Write AGENTS.md for this repo",
  },
  {
    name: "/undo",
    description: "Undo the last turn's file changes",
    inSession: true,
  },
  {
    name: "/redo",
    description: "Take back the last /undo",
    inSession: true,
  },
  {
    name: "/revert",
    description: "Undo the file changes back to a message",
    inSession: true,
  },
  {
    name: "/diff",
    description: "Show the last turn's file changes",
    inSession: true,
  },
  {
    name: "/subagents",
    description: "See what a subagent did",
    inSession: true,
  },
  {
    name: "/permissions",
    description: "See and take back what you allowed",
  },
  {
    name: "/agents",
    description: "Choose who works with you, or press Tab",
  },
  {
    name: "/compact",
    description: "Summarize older history",
    inSession: true,
  },
  {
    name: "/budget",
    description: "Cap this session's credits",
    inSession: true,
  },
  {
    name: "/login",
    description: "Sign in with Clerk",
  },
  {
    name: "/logout",
    description: "Sign out",
  },
  {
    name: "/upgrade",
    description: "Buy credits",
  },
  {
    name: "/usage",
    description: "Show credits usage",
  },
  {
    name: "/theme",
    description: "Change active theme",
  },
  {
    name: "/help",
    description: "Show the commands and keys",
  },
  // Last: Enter picks the first one, and that must not quit.
  {
    name: "/exit",
    description: "Exit the app",
  },
]);

export type PromptCommandName = (typeof promptCommands)[number]["name"];

export type SessionCommandName = Extract<
  (typeof promptCommands)[number],
  { inSession: true }
>["name"];

export function isSessionCommand(
  name: PromptCommandName,
): name is SessionCommandName {
  return promptCommands.some(
    (command) => command.name === name && "inSession" in command,
  );
}

export type PromptCommandInvocation = {
  name: PromptCommandName;
  args: string[];
  input: string;
};

export function parsePromptCommand(
  input: string,
): PromptCommandInvocation | null {
  const [name, ...args] = input.trim().split(/\s+/);
  const command = promptCommands.find((command) => command.name === name);

  if (!command) {
    return null;
  }

  return { name: command.name, args, input };
}

export function createPromptCommandInvocation(
  name: PromptCommandName,
): PromptCommandInvocation {
  return { name, args: [], input: name };
}

/** Names that Command Files can't take, without the `/`. */
export const builtInNames = promptCommands.map(({ name }) => name.slice(1));

/** What the `/` menu lists. */
export type PromptMenuItem =
  | { kind: "built_in"; name: PromptCommandName; description: string }
  /** From a Command File, of the user's or the project's. */
  | { kind: "file"; name: string; description: string }
  /** A file that can't be used, by its file name, and why. */
  | {
      kind: "problem";
      name: string;
      description: string;
      problem: FileProblem;
    };

/** What Enter does with a typed or picked command. */
export type PromptCommandChoice =
  | { kind: "built_in"; command: PromptCommandInvocation }
  | { kind: "file"; name: string; args: string }
  | { kind: "problem"; problem: FileProblem }
  /** Its file was there before. */
  | { kind: "gone"; name: string };

type CommandFiles = Omit<Files<LoadedCommand>, "isRead">;

/**
 * What begins with `query`, such as "/lo". The exact name is first, because
 * Enter picks the first.
 */
export function getPromptMenuItems(
  query: string,
  { items: commands, problems }: CommandFiles,
): PromptMenuItem[] {
  const items: PromptMenuItem[] = [
    ...promptCommands.map((command) => ({
      kind: "built_in" as const,
      ...command,
    })),
    ...commands.map(({ name, description, trust }) => ({
      kind: "file" as const,
      name: `/${name}`,
      description: `${TRUST_MARKS[trust]}${description}`,
    })),
    ...problems.map((problem) => ({
      kind: "problem" as const,
      name: problem.file,
      description: problem.message,
      problem,
    })),
  ];
  const typed = (item: PromptMenuItem) =>
    item.kind === "problem" ? `/${item.name}` : item.name;
  const matching = items.filter((item) => typed(item).startsWith(query));
  return [
    ...matching.filter((item) => typed(item) === query),
    ...matching.filter((item) => typed(item) !== query),
  ];
}

/** A line of the menu, picked without arguments. */
export function chooseItem(item: PromptMenuItem): PromptCommandChoice {
  switch (item.kind) {
    case "built_in":
      return {
        kind: "built_in",
        command: createPromptCommandInvocation(item.name),
      };
    case "file":
      return { kind: "file", name: item.name.slice(1), args: "" };
    case "problem":
      return { kind: "problem", problem: item.problem };
  }
}

/** A command typed with its arguments. Null for a message. */
export function chooseTyped(
  input: string,
  { items: commands, problems, unread, gone }: CommandFiles,
): PromptCommandChoice | null {
  const command = parsePromptCommand(input);
  if (command !== null) {
    return { kind: "built_in", command };
  }
  const [, name, args = ""] = /^\/(\S+)([\s\S]*)$/.exec(input.trim()) ?? [];
  if (commands.some((each) => each.name === name) && name !== undefined) {
    return { kind: "file", name, args: args.trim() };
  }
  const problem =
    name === undefined ? undefined : problemOf(name, { problems, unread });
  if (problem !== undefined) {
    return { kind: "problem", problem };
  }
  // Not a message: the model would be sent a name that nobody said yes to.
  return name !== undefined && gone.includes(name)
    ? { kind: "gone", name }
    : null;
}
