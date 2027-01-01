import { lstatSync, realpathSync, type Stats } from "node:fs";
import path from "node:path";
import { HOME_SECRETS, isHiddenFile } from "./hidden-files";
import { SECRET_MARK } from "./secret-marks";

/**
 * Whether a file may hold a secret: the one place that decides it for
 * newcode's own tools, which run outside the sandbox (ADR-0017). By its name,
 * by where it is, or by the sandbox's mark, which a secret keeps when a
 * command gives it another name. There are no marks on Linux or where
 * commands never ran in the sandbox: there, only the name and place tell.
 */

/** Of an open file, or of one that was looked at: only files have the mark. */
export function hasSecretMark(info: Pick<Stats, "isFile" | "mode">): boolean {
  return info.isFile() && (info.mode & SECRET_MARK) !== 0;
}

/** Of what is at that path now: a link isn't the file that it leads to. */
export function isMarked(file: string): boolean {
  try {
    return hasSecretMark(lstatSync(file));
  } catch {
    return false;
  }
}

/** Whether a file of the project may hold a secret, by its name or its mark. */
export function isSecretFile(file: string): boolean {
  return isHiddenFile(file) || isMarked(file);
}

/**
 * Whether the sandbox hides a real path because of where it is: the user's
 * keys, and newcode's own folders. Matters when a project holds them, as the
 * home folder does.
 */
export function isHiddenAtHome(
  realFile: string,
  { home, ownDirs }: { home: string; ownDirs: readonly string[] },
): boolean {
  return isWithinAny(realFile, hiddenAtHome({ home, ownDirs }));
}

/**
 * Tells of absolute paths whether the file may hold a secret. Pass the path
 * as it was named and the real one: a link called `.env` is one, and so is a
 * link to one. Looks up the user's folders once, for a search of many files.
 */
export function createSecretCheck({
  root,
  home,
  ownDirs,
}: {
  root: string;
  home: string;
  ownDirs: readonly string[];
}): (file: string) => boolean {
  const atHome = hiddenAtHome({ home, ownDirs });
  return (file) =>
    isHiddenFile(path.relative(root, file)) ||
    isWithinAny(file, atHome) ||
    isMarked(file);
}

function hiddenAtHome({
  home,
  ownDirs,
}: {
  home: string;
  ownDirs: readonly string[];
}): string[] {
  const secrets = [...HOME_SECRETS.folders, ...HOME_SECRETS.files].map((name) =>
    path.join(home, name),
  );
  return [...secrets, ...ownDirs].flatMap((each) => [each, realPathOr(each)]);
}

function isWithinAny(file: string, folders: readonly string[]): boolean {
  return folders.some(
    (each) => file === each || file.startsWith(each + path.sep),
  );
}

function realPathOr(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}
