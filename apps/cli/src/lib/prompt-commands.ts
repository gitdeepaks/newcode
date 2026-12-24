type PromptCommandDefinition = {
  name: string;
  description: string;
};

function definePromptCommands<
  const Commands extends readonly PromptCommandDefinition[],
>(commands: Commands) {
  return commands;
}

const promptCommands = definePromptCommands([
  {
    name: "/exit",
    description: "Exit the app",
  },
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
  },
  {
    name: "/fork",
    description: "Copy this session into a new one",
  },
  {
    name: "/export",
    description: "Save this session as Markdown (or json)",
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
  },
  {
    name: "/redo",
    description: "Take back the last /undo",
  },
  {
    name: "/revert",
    description: "Undo the file changes back to a message",
  },
  {
    name: "/diff",
    description: "Show the last turn's file changes",
  },
  {
    name: "/subagents",
    description: "See what a subagent did",
  },
  {
    name: "/permissions",
    description: "See and take back what you allowed",
  },
  {
    name: "/compact",
    description: "Summarize older history",
  },
  {
    name: "/budget",
    description: "Cap this session's credits",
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
]);

export type PromptCommandName = (typeof promptCommands)[number]["name"];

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

export function getPromptCommandSuggestions(query: string) {
  return promptCommands.filter((command) => command.name.startsWith(query));
}
