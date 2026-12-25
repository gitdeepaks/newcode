import type { FileReads, StaleRead } from "../edits/file-reads";
import { describeRead } from "./model-output";
import { READ_MAX_CHARS, readPage } from "./read-page";

/** Starts the part of a refusal that only the model gets. */
const SHOWN =
  "Don't call read_file for what is below: each file is whole, as it is now, with line numbers, and counts as read. Check your change against it, and send it again now.";

/** A file that a tool is about to change. */
type FileToChange = {
  realPath: string;
  content: string;
  /** As the model named it. */
  file: string;
};

/**
 * Throws unless the model has read the files as they are now (ADR-0018). For
 * any tool that changes files that exist, all of them in one call.
 *
 * The refusal gives the text of the files too, so that the model needn't ask
 * for it: only whole files, and no more in all than one read_file gives.
 */
export function assertSeen(
  reads: FileReads | undefined,
  files: readonly FileToChange[],
): void {
  if (reads === undefined) {
    return;
  }
  const messages: string[] = [];
  const shown: string[] = [];
  let room = READ_MAX_CHARS;
  for (const { realPath, content, file } of files) {
    const seen = reads.check(realPath, content);
    if (seen.ok) {
      continue;
    }
    const page = readPage(content);
    const isShown =
      seen.error !== "shown" && !page.truncated && content.length <= room;
    if (isShown) {
      room -= content.length;
      shown.push(`${file}\n${describeRead(page)}`);
      reads.show(realPath, content);
    }
    messages.push(staleMessage(seen.error, file, isShown));
  }
  if (messages.length > 0) {
    throw new Error(
      [
        messages.join("\n"),
        ...(shown.length === 0 ? [] : [SHOWN, ...shown]),
      ].join("\n\n"),
    );
  }
}

/** A tool's error without the text of files: to store, and for the screen. */
export function withoutShownFiles(errorText: string): string {
  const start = errorText.indexOf(`\n\n${SHOWN}\n\n`);
  return start === -1 ? errorText : errorText.slice(0, start);
}

/** A file that is shown isn't to be read: a model does what this says. */
function staleMessage(
  reason: StaleRead,
  file: string,
  isShown: boolean,
): string {
  switch (reason) {
    case "unread":
      return isShown
        ? `You hadn't read ${file} yet. Nothing was changed.`
        : `Read ${file} with read_file before changing it. Nothing was changed.`;
    case "changed":
      return `${file} changed since you last read it, perhaps by the user. ${isShown ? "" : "Read it again before changing it. "}Nothing was changed.`;
    case "shown":
      return `The text of ${file} is in an earlier result of this step. Check your change against it, and send it again. Nothing was changed.`;
  }
}
