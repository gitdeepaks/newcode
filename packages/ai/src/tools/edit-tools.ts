import { readFile as fsReadFile, lstat, mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import { applyEdits, type Edit, type EditError } from "../edits/edit-engine";
import { describeChange } from "../edits/file-diff";
import type { FileReads, StaleRead } from "../edits/file-reads";
import { hasLineNumbers } from "../edits/line-numbers";
import { applyHunks, type HunkError, parsePatch } from "../edits/patch";
import { resolveWithinWorkspace } from "../workspace";
import type { ToolOptions } from "./definition";
import { changeFile, replaceFile } from "./file-writes";
import type {
  ApplyPatchInput,
  ApplyPatchOutput,
  EditFileInput,
  EditFileOutput,
  MultiEditInput,
  PatchedFile,
} from "./specs";

// edit_file and multi_edit -----------------------------------------------------

export function editFile(
  workspaceRoot: string,
  input: EditFileInput,
  options: ToolOptions = {},
): Promise<EditFileOutput> {
  const { path: file, ...edit } = input;
  return editInPlace(workspaceRoot, file, [edit], options);
}

export function multiEdit(
  workspaceRoot: string,
  input: MultiEditInput,
  options: ToolOptions = {},
): Promise<EditFileOutput> {
  return editInPlace(workspaceRoot, input.path, input.edits, options);
}

async function editInPlace(
  workspaceRoot: string,
  file: string,
  edits: readonly Edit[],
  { reads }: ToolOptions,
): Promise<EditFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, file);
  return changeFile(abs, async (realPath) => {
    const original = await fsReadFile(realPath, "utf8");
    assertSeen(reads, realPath, original, file);
    const applied = applyEdits(
      original,
      edits,
      displayPath(workspaceRoot, abs),
    );
    if (!applied.ok) {
      throw new Error(describeEditError(applied.error, file, edits.length));
    }
    const { content, change, replacements, matchedBy } = applied.value;
    await replaceFile(realPath, content);
    reads?.saw(realPath, content);
    return { replacements, matchedBy, change };
  });
}

function describeEditError(
  error: EditError,
  file: string,
  editCount: number,
): string {
  const which =
    editCount === 1
      ? ""
      : ` (edit ${error.edit + 1} of ${editCount}; no edit was made)`;
  switch (error.kind) {
    case "not_found": {
      const closest =
        error.closest !== null
          ? ` The closest text starts at line ${error.closest.line}:\n${error.closest.text}\nCopy oldString from the file as it is.`
          : editCount > 1
            ? " multi_edit changes one file: give an edit for another file a call of its own. Otherwise read the file again and copy oldString from it."
            : " Read the file again and copy oldString from it.";
      return `oldString not found in ${file}${which}, even ignoring whitespace and indentation.${closest}`;
    }
    case "line_numbers":
      return lineNumbersMessage(`newString for ${file}${which}`);
    case "ambiguous":
      return `oldString matches ${error.lines.length} places in ${file}${which}, at lines ${listed(error.lines)}. Add the lines around the one you mean, or pass replaceAll: true to change them all.`;
  }
}

// apply_patch ------------------------------------------------------------------

/** One file's part in a patch, worked out before anything is written. */
type PlannedFile = {
  abs: string;
  /** As the user sees it. */
  shown: string;
  realPath: string;
  /** Null when the file doesn't exist yet. */
  before: string | null;
  /** Null when the patch deletes it. */
  after: string | null;
};

export async function applyPatch(
  workspaceRoot: string,
  input: ApplyPatchInput,
  { reads }: ToolOptions = {},
): Promise<ApplyPatchOutput> {
  const parsed = parsePatch(input.patch);
  if (!parsed.ok) {
    throw new Error(
      `The patch can't be read: ${parsed.error}. Nothing was changed.`,
    );
  }
  const planned: PlannedFile[] = [];
  const files: PatchedFile[] = [];
  const named = new Set<string>();
  function plan(file: string, before: string | null, after: string | null) {
    const abs = resolveWithinWorkspace(workspaceRoot, file);
    const realPath = realPathOf(abs);
    if (named.has(realPath)) {
      throw new Error(`${file} is in the patch twice. Nothing was changed.`);
    }
    named.add(realPath);
    planned.push({
      abs,
      shown: displayPath(workspaceRoot, abs),
      realPath,
      before,
      after,
    });
    return { abs, realPath };
  }

  for (const operation of parsed.value) {
    switch (operation.kind) {
      case "add": {
        const { abs } = plan(operation.path, null, operation.content);
        if ((await readIfFile(abs)) !== null) {
          throw new Error(
            `${operation.path} already exists: update it with *** Update File instead. Nothing was changed.`,
          );
        }
        assertNoLineNumbers(operation.content, null, operation.path);
        files.push({
          path: displayPath(workspaceRoot, abs),
          action: "added",
          change: describeChange(
            displayPath(workspaceRoot, abs),
            null,
            operation.content,
          ),
        });
        break;
      }
      case "delete": {
        const abs = resolveWithinWorkspace(workspaceRoot, operation.path);
        const before = await mustRead(abs, operation.path);
        assertSeen(reads, realPathOf(abs), before, operation.path);
        plan(operation.path, before, null);
        files.push({
          path: displayPath(workspaceRoot, abs),
          action: "deleted",
          change: null,
        });
        break;
      }
      case "update": {
        const abs = resolveWithinWorkspace(workspaceRoot, operation.path);
        const before = await mustRead(abs, operation.path);
        assertSeen(reads, realPathOf(abs), before, operation.path);
        const applied = applyHunks(before, operation.hunks);
        if (!applied.ok) {
          throw new Error(describeHunkError(applied.error, operation.path));
        }
        if (operation.moveTo === null) {
          plan(operation.path, before, applied.value);
          files.push({
            path: displayPath(workspaceRoot, abs),
            action: "updated",
            change: describeChange(
              displayPath(workspaceRoot, abs),
              before,
              applied.value,
            ),
          });
          break;
        }
        plan(operation.path, before, null);
        const { abs: to } = plan(operation.moveTo, null, applied.value);
        if ((await readIfFile(to)) !== null) {
          throw new Error(
            `${operation.moveTo} already exists, so ${operation.path} can't move there. Nothing was changed.`,
          );
        }
        files.push({
          path: displayPath(workspaceRoot, to),
          action: "moved",
          from: displayPath(workspaceRoot, abs),
          change: describeChange(
            displayPath(workspaceRoot, to),
            before,
            applied.value,
          ),
        });
        break;
      }
    }
  }

  for (const file of planned) {
    await commit(file, reads);
  }
  return { files };
}

/**
 * Writes one planned file, unless it changed since it was read for the plan:
 * then the rest of the patch stops there.
 */
async function commit(
  { abs, shown, realPath, before, after }: PlannedFile,
  reads: FileReads | undefined,
): Promise<void> {
  if (after !== null) {
    await mkdir(path.dirname(abs), { recursive: true });
  }
  await changeFile(abs, async (target) => {
    if ((await readIfFile(target)) !== before) {
      throw new Error(
        `${shown} changed while the patch was applied, so the patch stopped there: the files before it in the patch were changed. Read ${shown} again.`,
      );
    }
    if (after === null) {
      // `abs`, not the real path: deleting a link leaves the file it names.
      await unlink(abs);
      reads?.forget(realPath);
      return;
    }
    await replaceFile(target, after);
    reads?.saw(target, after);
  });
}

function describeHunkError(error: HunkError, file: string): string {
  if (error.reason === "line numbers") {
    return lineNumbersMessage(`Change ${error.hunk + 1} of ${file}`);
  }
  const what =
    error.reason === "context not found"
      ? `the line after @@ in change ${error.hunk + 1} isn't in ${file}`
      : `the lines of change ${error.hunk + 1} aren't in ${file}, even ignoring whitespace and indentation`;
  const closest =
    error.closest === null
      ? " Read the file again and copy the unchanged and - lines from it."
      : ` The closest text starts at line ${error.closest.line}:\n${error.closest.text}`;
  return `The patch doesn't apply: ${what}. Nothing was changed.${closest}`;
}

// Shared -----------------------------------------------------------------------

/**
 * Throws unless the model has read the file as it is now (ADR-0018). For
 * any tool that changes a file that exists.
 */
export function assertSeen(
  reads: FileReads | undefined,
  realPath: string,
  content: string,
  file: string,
): void {
  const seen = reads?.check(realPath, content);
  if (seen !== undefined && !seen.ok) {
    throw new Error(staleMessage(seen.error, file));
  }
}

/** Throws if a file's new content came with read_file's line numbers. */
export function assertNoLineNumbers(
  content: string,
  before: string | null,
  file: string,
): void {
  if (hasLineNumbers(content, before)) {
    throw new Error(lineNumbersMessage(`The content for ${file}`));
  }
}

function lineNumbersMessage(what: string): string {
  return `${what} starts with the line numbers of read_file, which aren't part of a file. Send it without them. If the file should have such numbers, write them with bash. Nothing was changed.`;
}

function staleMessage(reason: StaleRead, file: string): string {
  switch (reason) {
    case "unread":
      return `Read ${file} with read_file before changing it. Nothing was changed.`;
    case "changed":
      return `${file} changed since you last read it, perhaps by the user. Read it again before changing it. Nothing was changed.`;
  }
}

async function mustRead(abs: string, file: string): Promise<string> {
  const content = await readIfFile(abs);
  if (content === null) {
    throw new Error(`${file} doesn't exist. Nothing was changed.`);
  }
  return content;
}

/** The file's text, or null if there is no file there. */
async function readIfFile(abs: string): Promise<string | null> {
  try {
    const target = await lstat(abs);
    if (target.isDirectory()) {
      throw new Error(`${abs} is a directory`);
    }
    return await fsReadFile(abs, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/** From the Workspace root, with forward slashes. */
export function displayPath(workspaceRoot: string, abs: string): string {
  return path.relative(workspaceRoot, abs).split(path.sep).join("/");
}

function listed(numbers: readonly number[]): string {
  if (numbers.length < 2) {
    return numbers.join("");
  }
  return `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;
}
