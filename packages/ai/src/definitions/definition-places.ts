import { lstatSync, readdirSync } from "node:fs";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";

/** The two kinds of files, by the name of their folder. */
export const definitionKinds = ["commands", "agents"] as const;
export type DefinitionKind = (typeof definitionKinds)[number];

/** A project's folder of them, from the Workspace root. */
export const projectFolder = (kind: DefinitionKind) => `.newcode/${kind}`;

/** Where Command Files or Agent Files are, by real paths. */
export type DefinitionPlace = {
  kind: DefinitionKind;
  /** The user's own, for every project. */
  isUsers: boolean;
  folder: string;
  /** What the links in the folder lead to. */
  linked: string[];
};

/**
 * Where a write changes a slash command or an agent (ADR-0020): the project's
 * folders, also before they are there, and the user's, which can be links into
 * it.
 */
export function definitionPlaces({
  root,
  userDir,
}: {
  root: string;
  /** The user's `~/.config/newcode`; null for none. */
  userDir: string | null;
}): DefinitionPlace[] {
  return [
    ...(userDir === null
      ? []
      : definitionKinds.map((kind) =>
          placeAt(kind, path.join(userDir, kind), true),
        )),
    ...definitionKinds.map((kind) =>
      placeAt(kind, path.join(root, projectFolder(kind)), false),
    ),
  ];
}

/** Whether a file, by its real path, is a definition in one of these. */
export function isInPlace(
  places: readonly DefinitionPlace[],
  realFile: string,
): boolean {
  return places.some(
    ({ folder, linked }) =>
      linked.includes(realFile) ||
      (path.dirname(realFile) === folder && isDefinitionFile(realFile)),
  );
}

function placeAt(
  kind: DefinitionKind,
  named: string,
  isUsers: boolean,
): DefinitionPlace {
  const folder = realPathOf(named);
  return { kind, isUsers, folder, linked: linksIn(folder) };
}

function linksIn(folder: string): string[] {
  try {
    return readdirSync(folder)
      .filter(isDefinitionFile)
      .map((name) => path.join(folder, name))
      .filter((file) => lstatSync(file).isSymbolicLink())
      .map((file) => realPathOf(file));
  } catch {
    return [];
  }
}

/** By its name or its path. */
export const isDefinitionFile = (file: string) =>
  file.endsWith(".md") && !path.basename(file).startsWith(".");
