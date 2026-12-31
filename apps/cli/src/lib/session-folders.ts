import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { getDataRoot } from "./config-paths";

/** It becomes a file's name. */
const sessionIdSchema = z.string().regex(/^[\w-]+$/);

/**
 * Which folder each session was last used in, for /sessions. Only this
 * computer knows: the server isn't told. A file for each session, so that two
 * windows never write the same one.
 */
export function openSessionFolders(dir: string) {
  return {
    async remember(sessionId: string, folder: string): Promise<void> {
      if (!sessionIdSchema.safeParse(sessionId).success) {
        return;
      }
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
        await writeFile(join(dir, sessionId), folder, { mode: 0o600 });
      } catch {
        // The list then doesn't name it.
      }
    },

    async forget(sessionId: string): Promise<void> {
      if (sessionIdSchema.safeParse(sessionId).success) {
        await rm(join(dir, sessionId), { force: true }).catch(() => {});
      }
    },

    /** The folder's name by session, of those that are known. */
    async names(): Promise<ReadonlyMap<string, string>> {
      const ids = await readdir(dir).catch(() => []);
      const named = await Promise.all(
        ids.map(async (id) => {
          const folder = await readFile(join(dir, id), "utf8").catch(() => "");
          return [id, basename(folder)] as const;
        }),
      );
      return new Map(named.filter(([, name]) => name !== ""));
    },
  };
}

export const sessionFolders = openSessionFolders(
  join(getDataRoot(), "session-folders"),
);
