import { homedir } from "node:os";
import { join } from "node:path";

/** For what the CLI makes itself, and can do without. */
export function getDataRoot() {
  return process.env.XDG_DATA_HOME
    ? join(process.env.XDG_DATA_HOME, "newcode")
    : join(homedir(), ".local", "share", "newcode");
}

export function getConfigRoot() {
  return process.env.XDG_CONFIG_HOME
    ? join(process.env.XDG_CONFIG_HOME, "newcode")
    : join(homedir(), ".config", "newcode");
}
