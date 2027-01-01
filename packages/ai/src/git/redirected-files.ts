import { lstatSync, type Stats } from "node:fs";
import path from "node:path";

/** Runs git in the folder; null if it failed. */
type Ask = (args: string[]) => Promise<string | null>;

/** As far as git itself follows a ref that names another. */
const MAX_STEPS = 5;

/**
 * Git writes its index, refs and logs through links, and a command in the
 * sandbox can put one in git's folder. Git that runs outside would then write
 * to a file that the command can't. Gives the first such link among what git
 * writes when it changes these refs, or null. Git makes none itself.
 *
 * It looks before git runs: a command that is still running can be quicker.
 */
export async function redirectedFile(
  root: string,
  ask: Ask,
  refs: readonly string[],
): Promise<string | null> {
  const written = new Set(["index"]);
  for (const first of refs) {
    let ref: string | null = first;
    for (let step = 0; ref !== null && step < MAX_STEPS; step += 1) {
      written.add(ref).add(`logs/${ref}`);
      ref = await ask(["symbolic-ref", "--quiet", ref]);
    }
  }
  const printed = await ask([
    "rev-parse",
    "--git-dir",
    "--git-common-dir",
    ...[...written].flatMap((name) => ["--git-path", name]),
  ]);
  if (printed === null) {
    // Not a repository: git says so itself.
    return null;
  }
  // From the folder that git runs in, or absolute.
  const [own = "", common = "", ...files] = printed
    .split("\n")
    .map((each) => path.resolve(root, each));
  for (const file of files) {
    const folder = [own, common].find((each) => file.startsWith(`${each}/`));
    const link = folder === undefined ? file : linkOnTheWay(folder, file);
    if (link !== null) {
      return link;
    }
  }
  return null;
}

/** What is a link, or has another name too, from `folder` down to `file`. */
function linkOnTheWay(folder: string, file: string): string | null {
  let current = folder;
  for (const name of path.relative(folder, file).split(path.sep)) {
    current = path.join(current, name);
    let info: Stats;
    try {
      info = lstatSync(current);
    } catch {
      return null;
    }
    if (info.isSymbolicLink() || (info.isFile() && info.nlink > 1)) {
      return current;
    }
  }
  return null;
}
