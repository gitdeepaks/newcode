import { subagentSchema } from "newcode-ai";

/** Of the agent files that this run of newcode has read, also if gone since. */
const fromFiles = new Set<string>();

export function rememberAgents(names: readonly string[]) {
  for (const name of names) {
    fromFiles.add(name);
  }
}

export const isKnownAgent = (name: string): boolean =>
  subagentSchema.safeParse(name).success || fromFiles.has(name);
