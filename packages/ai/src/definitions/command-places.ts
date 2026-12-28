import { lstatSync, readdirSync } from "node:fs";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";

export const COMMANDS_FOLDER = "commands";
export const PROJECT_COMMANDS = `.newcode/${COMMANDS_FOLDER}`;

/** Where Command Files are, by real paths. */
export type CommandPlace = {
  /** The user's own, for every project. */
  isUsers: boolean;
  folder: string;
  /** What the links in the folder lead to. */
  linked: string[];
};

/**
 * Where a write changes a slash command (ADR-0020): the project's folder,
 * also before it is there, and the user's, which can be a link into it.
 */
export function commandPlaces({
  root,
  userDir,
}: {
  root: string;
  /** The user's `~/.config/newcode`; null for none. */
  userDir: string | null;
}): CommandPlace[] {
  const users =
    userDir === null
      ? []
      : [placeAt(path.join(userDir, COMMANDS_FOLDER), true)];
  return [...users, placeAt(path.join(root, PROJECT_COMMANDS), false)];
}

/** Whether a file, by its real path, is a Command File of one of these. */
export function isInPlace(
  places: readonly CommandPlace[],
  realFile: string,
): boolean {
  return places.some(
    ({ folder, linked }) =>
      linked.includes(realFile) ||
      (path.dirname(realFile) === folder && isCommandFile(realFile)),
  );
}

function placeAt(named: string, isUsers: boolean): CommandPlace {
  const folder = realPathOf(named);
  return { isUsers, folder, linked: linksIn(folder) };
}

function linksIn(folder: string): string[] {
  try {
    return readdirSync(folder)
      .filter(isCommandFile)
      .map((name) => path.join(folder, name))
      .filter((file) => lstatSync(file).isSymbolicLink())
      .map((file) => realPathOf(file));
  } catch {
    return [];
  }
}

/** By its name or its path. */
export const isCommandFile = (file: string) =>
  file.endsWith(".md") && !path.basename(file).startsWith(".");
