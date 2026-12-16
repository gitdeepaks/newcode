import { z } from "zod";

/** Files listed by name before "and N more". */
const MAX_LISTED_FILES = 50;
/** Turns named before "and N more". */
const MAX_NAMED_TURNS = 20;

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
/** Some of the Turns, by how the user's message began, and how many. */
export const turnListSchema = z.object({
  prompts: z.array(z.string().max(200)).max(MAX_NAMED_TURNS),
  total: z.number().int().nonnegative(),
});

export const undoNoteSchema = z.object({
  /**
   * The Turns whose changes were undone, oldest first. Missing from CLIs
   * that came before it.
   */
  turns: turnListSchema.optional(),
  /** Put back to what they were before the turn. */
  restored: fileListSchema,
  /** Created in the turn, now deleted. */
  deleted: fileListSchema,
  /** Changed since by someone else, so left alone. */
  kept: fileListSchema,
});

export type UndoNote = z.infer<typeof undoNoteSchema>;

export type FileList = z.infer<typeof fileListSchema>;

export type TurnList = z.infer<typeof turnListSchema>;

export function listTurns(prompts: readonly string[]): TurnList {
  return { prompts: prompts.slice(0, MAX_NAMED_TURNS), total: prompts.length };
}

export function listFiles(paths: readonly string[]): FileList {
  return { paths: paths.slice(0, MAX_LISTED_FILES), total: paths.length };
}

/** The note as the model reads it. */
export function formatUndoNote({
  turns,
  restored,
  deleted,
  kept,
}: UndoNote): string {
  return [
    "<undo>",
    "The user undid file changes you made earlier in this conversation.",
    ...(turns === undefined || turns.total === 0 ? [] : [nameTurns(turns)]),
    ...describe("Back to how they were before you changed them", restored),
    ...describe("Created by you, now deleted", deleted),
    ...describe("Not undone, because they changed again since", kept),
    "Only files were undone: commits, installs and other effects of commands you ran are still there. Read a file again before relying on what you remember of it, and don't redo the changes unless the user asks.",
    "</undo>",
  ].join("\n");
}

function nameTurns({ prompts, total }: TurnList): string {
  const named = prompts.map((prompt) =>
    prompt === "" ? "(a message without text)" : `"${prompt}"`,
  );
  const more = total - named.length;
  const list = `${named.join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
  return `${total === 1 ? "The turn" : "The turns"} undone, oldest first, named by how the user's message began: ${list}.`;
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
