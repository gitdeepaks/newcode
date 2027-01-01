import { homedir } from "node:os";
import { configPath } from "./config";

/**
 * Tells the user how to let a command see a variable that newcode kept from
 * it. A project can print any name, so it also says what that would share.
 */
export function describeMissingEnv(names: readonly string[]): string {
  const home = homedir();
  const file = configPath.startsWith(`${home}/`)
    ? `~${configPath.slice(home.length)}`
    : configPath;
  return names.length === 0
    ? `This may have failed because newcode keeps your environment variables from commands. /permissions names them. To share one, add it to "passEnv" in ${file} and start newcode again.`
    : `newcode kept ${names.join(", ")} from this command, since it may be a secret. To share it with commands and the model, add ${names.map((name) => `"${name}"`).join(", ")} to "passEnv" in ${file} and start newcode again.`;
}
