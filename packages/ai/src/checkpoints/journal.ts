import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { changeFile, replaceFile } from "../tools/file-writes";

const fileStateSchema = z
  .object({
    mode: z.enum(["100644", "100755", "120000"]),
    oid: z.string().regex(/^[0-9a-f]{40,64}$/),
    permissions: z.number().int().optional(),
    isSecret: z.literal(true).optional(),
  })
  .nullable();

/** `repo` is "" for the Workspace, or the path of a repository inside it. */
const repoPathSchema = z.string();

const recordingSchema = z.object({
  /** The snapshots that hold the contents, so cleaning up spares them. */
  trees: z.array(
    z.object({ repo: repoPathSchema, before: z.string(), after: z.string() }),
  ),
  changes: z.array(
    z.object({
      repo: repoPathSchema,
      /** From the repository's root. */
      path: z.string(),
      before: fileStateSchema,
      after: fileStateSchema,
    }),
  ),
});

const fateSchema = z.enum(["restored", "deleted", "kept", "failed"]);

const turnSchema = z.object({
  id: z.string(),
  /** The user's message that started it; null in older journals. */
  messageId: z.string().nullable().default(null),
  /** How the user's message starts, to name the Turn. */
  prompt: z.string(),
  /**
   * Set when its message was never sent: a slash command that ran something
   * and then ended. `after` is the message before it, if there is one.
   */
  unsent: z.object({ after: z.string().nullable() }).nullable().default(null),
  startedAt: z.number(),
  /** What each tool call changed, in order. */
  calls: z.array(recordingSchema),
  /** Things that changed and can't be put back. */
  uncovered: z.array(z.string()),
  /** Some of what the Turn changed may be missing here. */
  incomplete: z.boolean(),
  /** Where the agent moved a repository's HEAD. */
  headMoves: z.array(
    z.object({
      repo: repoPathSchema,
      from: z.string().nullable(),
      to: z.string(),
    }),
  ),
  /**
   * Set once `/undo` starts on the Turn. Like a tool call, it records what it
   * changed, so a mistaken undo can be reversed.
   */
  undo: recordingSchema
    .extend({
      at: z.number(),
      finished: z.boolean(),
      /** What it did to each file, so a redo can take back its note. */
      fates: z.record(z.string(), fateSchema).default({}),
    })
    .nullable(),
});

const journalSchema = z.object({
  version: z.literal(1),
  /** Oldest first. */
  turns: z.array(turnSchema),
  /** What undo did to each file, until the next message tells the model. */
  untold: z.record(z.string(), fateSchema),
  /** The Turns whose files that undo put back, for the same message. */
  untoldTurns: z
    .array(
      z.object({ id: z.string(), prompt: z.string(), startedAt: z.number() }),
    )
    .default([]),
  /**
   * What `/redo` can take back, the latest last: the Turns of each undo,
   * newest first. Emptied by the next message.
   */
  redo: z.array(z.array(z.string())).default([]),
});

export type Recording = z.infer<typeof recordingSchema>;
export type Turn = z.infer<typeof turnSchema>;
export type Journal = z.infer<typeof journalSchema>;
export type Fate = z.infer<typeof fateSchema>;

/** A name for a file or folder, from text that may not be one. */
export function fileNameFor(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

export function journalsDir(workspaceDir: string): string {
  return path.join(workspaceDir, "sessions");
}

export function reposDir(workspaceDir: string): string {
  return path.join(workspaceDir, "repos");
}

/** A missing or damaged journal reads as an empty one. */
export function readJournal(file: string): Journal {
  try {
    return journalSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return { version: 1, turns: [], untold: {}, untoldTurns: [], redo: [] };
  }
}

export async function saveJournal(
  file: string,
  journal: Journal,
): Promise<void> {
  const content = JSON.stringify(journal);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await changeFile(file, (target) => replaceFile(target, content, 0o600));
}

export function isEmptyJournal({
  turns,
  untold,
  untoldTurns,
}: Journal): boolean {
  return (
    turns.length === 0 &&
    Object.keys(untold).length === 0 &&
    untoldTurns.length === 0
  );
}

export async function deleteJournal(file: string): Promise<void> {
  await rm(file, { force: true });
}

/** Every Session's journal of one Workspace, the one used last at the end. */
export async function listJournals(
  workspaceDir: string,
): Promise<{ file: string; usedAt: number }[]> {
  const dir = journalsDir(workspaceDir);
  const names = await readdir(dir).catch(() => []);
  const journals = await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map(async (name) => {
        const file = path.join(dir, name);
        const stats = await stat(file).catch(() => null);
        return stats === null ? [] : [{ file, usedAt: stats.mtimeMs }];
      }),
  );
  return journals.flat().sort((a, b) => a.usedAt - b.usedAt);
}

/** The snapshots a Turn needs, of one repository. */
export function treesOf(turn: Turn, repo: string): string[] {
  return [...turn.calls, ...(turn.undo === null ? [] : [turn.undo])]
    .flatMap(({ trees }) => trees)
    .filter((tree) => tree.repo === repo)
    .flatMap(({ before, after }) => [before, after]);
}
