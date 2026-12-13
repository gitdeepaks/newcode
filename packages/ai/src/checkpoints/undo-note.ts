import { z } from "zod";

/** Files listed by name before "and N more". */
const MAX_LISTED_FILES = 50;

/** Some of the paths, and how many there are. */
export const fileListSchema = z.object({
  paths: z.array(z.string().max(4_096)).max(MAX_LISTED_FILES),
  total: z.number().int().nonnegative(),
});

/**
 * What the user undid since their last message. The CLI attaches it to the
 * next one as a `data-undo` part, so the model doesn't take its edits to
 * still be there.
 */
export const undoNoteSchema = z.object({
  /** Put back to what they were before the turn. */
  restored: fileListSchema,
  /** Created in the turn, now deleted. */
  deleted: fileListSchema,
  /** Changed since by someone else, so left alone. */
  kept: fileListSchema,
});

export type UndoNote = z.infer<typeof undoNoteSchema>;

export type FileList = z.infer<typeof fileListSchema>;

export function listFiles(paths: readonly string[]): FileList {
  return { paths: paths.slice(0, MAX_LISTED_FILES), total: paths.length };
}

/** The note as the model reads it. */
export function formatUndoNote({ restored, deleted, kept }: UndoNote): string {
  return [
    "<undo>",
    "The user undid file changes you made earlier in this conversation.",
    ...describe("Back to how they were before you changed them", restored),
    ...describe("Created by you, now deleted", deleted),
    ...describe("Not undone, because they changed again since", kept),
    "Only files were undone: commits, installs and other effects of commands you ran are still there. Read a file again before relying on what you remember of it, and don't redo the changes unless the user asks.",
    "</undo>",
  ].join("\n");
}

function describe(label: string, files: FileList): string[] {
  return files.total === 0 ? [] : [`${label}: ${nameFiles(files)}.`];
}

/** The files in one line, e.g. `a.ts, b.ts, and 3 more`. */
export function nameFiles(
  { paths, total }: FileList,
  most = MAX_LISTED_FILES,
): string {
  const named = paths.slice(0, most);
  const more = total - named.length;
  return `${named.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}
