import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { getConfigRoot } from "./config-paths";

/** Variables of the user's environment that commands may see, by name. */
export const passEnvSchema = z.array(z.string()).optional().catch(undefined);

/** From the config file, without loading the rest of what reads it. */
export function readPassEnv(): string[] {
  try {
    const text = readFileSync(join(getConfigRoot(), "config.json"), "utf8");
    return (
      z.looseObject({ passEnv: passEnvSchema }).parse(JSON.parse(text))
        .passEnv ?? []
    );
  } catch {
    return [];
  }
}
