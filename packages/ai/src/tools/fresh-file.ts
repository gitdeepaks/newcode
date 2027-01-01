import { constants } from "node:fs";
import { open, rm } from "node:fs/promises";

/**
 * Writes a file where a command in the sandbox could have put something
 * before: a link there, hard or not, would make newcode, outside the sandbox,
 * write to another file. What is there goes, and the new file is only made if
 * nothing took its place meanwhile. Throws if that can't be done.
 */
export async function writeFresh(file: string, content: string): Promise<void> {
  // The link itself, and never a folder.
  await rm(file, { force: true });
  const handle = await open(
    file,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
  );
  try {
    await handle.writeFile(content);
  } finally {
    await handle.close();
  }
}
