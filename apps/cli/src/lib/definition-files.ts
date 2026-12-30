import { loadAgents, loadCommands } from "newcode-ai/client";
import { getConfigRoot } from "./config-paths";
import { rememberAgents } from "./known-agents";
import { builtInNames } from "./prompt-commands";
import { createWatchedFiles } from "./watched-files";
import { workspaceRoot } from "./workspace-root";

const LOOK_EVERY_MS = 1000;

export const commandFiles = createWatchedFiles({
  load: async () => {
    const { commands, ...rest } = await loadCommands({
      userDir: getConfigRoot(),
      workspaceRoot,
      builtInNames,
    });
    return { items: commands, ...rest };
  },
  nameOf: ({ name }) => name,
  one: "A command file",
  many: "command files",
  allListedIn: "at the end of the / menu",
});

export const agentFiles = createWatchedFiles({
  load: async () => {
    const { agents, ...rest } = await loadAgents({
      userDir: getConfigRoot(),
      workspaceRoot,
    });
    rememberAgents(agents.map(({ definition }) => definition.name));
    return { items: agents, ...rest };
  },
  nameOf: ({ definition }) => definition.name,
  one: "An agent file",
  many: "agent files",
  allListedIn: "in /agents",
});

/**
 * Looks at the files now and about once a second, so that a new or changed one
 * is there without a restart. Returns how to stop.
 */
export function watchDefinitionFiles(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isStopped = false;
  async function look() {
    await Promise.all([commandFiles.refresh(), agentFiles.refresh()]);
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
