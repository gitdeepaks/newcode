import {
  accessSync,
  constants,
  lstatSync,
  readlinkSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** As far as the system itself follows links. */
const MAX_LINKS = 32;

/** Null until a sandbox has said where its commands write. */
let writable: Set<string> | null = null;

/**
 * Says where the agent's commands can write: `createSandbox` does, whether it
 * is on or not. What lies there never runs outside the sandbox by its name.
 */
export function commandsCanWriteTo(folders: readonly string[]): void {
  writable = new Set([...(writable ?? []), ...folders]);
}

/** As in a new process. For tests: their folders are all temporary ones. */
export function forgetWritableFolders(): void {
  writable = null;
}

/** The program is there, but only where a command could have put it. */
export class UnsafeProgramError extends Error {
  constructor(program: string, folders: readonly string[]) {
    super(
      `newcode found ${program} only in folders that commands can write to (${folders.join(", ")}), so it didn't start it: a command could have put it there. Tell the user, who can install ${program} in another folder of their PATH.`,
    );
  }
}

/** Nowhere on the PATH. With the code that starting it would have given. */
class MissingProgramError extends Error {
  readonly code = "ENOENT";
  constructor(program: string) {
    super(`${program} isn't installed: it is in no folder of the PATH`);
  }
}

/** Whether the agent's commands can, also through a link on its way. */
export function canCommandsWriteTo(file: string): boolean {
  return !isOutOfReach(file, writableNow());
}

const writableNow = () => idsOf(writable ?? [process.cwd(), "/tmp", tmpdir()]);

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The command and its variables for a program that newcode itself starts
 * outside the sandbox (ADR-0017): by its full path, and with a PATH for the
 * programs that it starts in turn, as git does with ssh and gpg. Both leave
 * out the folders that the agent's commands can write to, also where a link
 * leads there, and those without a full path. Throws when that leaves none.
 *
 * Not for what runs in the sandbox: a command there finds the project's own
 * `.venv/bin` and `node_modules/.bin` as the user does.
 */
export function outsideProgram(
  [program = "", ...args]: readonly string[],
  env: Env,
): { argv: string[]; env: Record<string, string | undefined> } {
  const places = writableNow();
  const folders = (env.PATH ?? "").split(path.delimiter);
  const safe = folders.filter(
    (folder) => path.isAbsolute(folder) && isOutOfReach(folder, places),
  );
  return {
    argv: [
      program.includes(path.sep) ? program : find(program, safe, folders),
      ...args,
    ],
    env: { ...env, PATH: safe.join(path.delimiter) },
  };

  function find(name: string, among: string[], all: string[]): string {
    const isThere = (folder: string) => isProgram(path.join(folder, name));
    const found = among
      .filter(isThere)
      .map((folder) => path.join(folder, name))
      .find((file) => isOutOfReach(file, places));
    if (found !== undefined) {
      return found;
    }
    const elsewhere = all.filter(
      (folder) => path.isAbsolute(folder) && isThere(folder),
    );
    throw elsewhere.length > 0
      ? new UnsafeProgramError(name, elsewhere)
      : new MissingProgramError(name);
  }
}

function isProgram(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether no step on the way to it lies in one of those folders. Every link is
 * followed by hand: one of them may lie there, though the end doesn't.
 */
function isOutOfReach(file: string, places: ReadonlySet<string>): boolean {
  let current = path.parse(file).root;
  const ahead = file.split(path.sep);
  let links = 0;
  try {
    for (let name = ahead.shift(); name !== undefined; name = ahead.shift()) {
      const next = path.join(current, name);
      const info = lstatSync(next);
      if (!info.isSymbolicLink()) {
        if (places.has(idOf(info))) {
          return false;
        }
        current = next;
        continue;
      }
      links += 1;
      if (links > MAX_LINKS) {
        return false;
      }
      const target = readlinkSync(next);
      current = path.isAbsolute(target) ? path.parse(target).root : current;
      ahead.unshift(...target.split(path.sep));
    }
    return true;
  } catch {
    // Not there, or not to be looked at.
    return false;
  }
}

/** By what they are on the disk: a folder can be spelled in many ways. */
function idsOf(folders: Iterable<string>): Set<string> {
  return new Set(
    [...folders].flatMap((folder) => {
      try {
        return [idOf(statSync(folder))];
      } catch {
        return [];
      }
    }),
  );
}

const idOf = ({ dev, ino }: { dev: number; ino: number }) => `${dev}:${ino}`;
