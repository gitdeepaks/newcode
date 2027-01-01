import { mkdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import { applyEdits, type Edit, type EditError } from "../edits/edit-engine";
import { describeChange } from "../edits/file-diff";
import type { FileReads } from "../edits/file-reads";
import { hasLineNumbers } from "../edits/line-numbers";
import {
  applyHunks,
  type HunkError,
  type PatchOperation,
  parsePatch,
} from "../edits/patch";
import { hasSecretMark } from "../sandbox/secret-files";
import { resolveWithinWorkspace } from "../workspace";
import { assertSeen } from "./assert-seen";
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
import {
  readText,
  readTextToChange,
  readTextToChangeOrNull,
} from "./text-files";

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
  { reads, mayShow }: ToolOptions,
): Promise<EditFileOutput> {
  const abs = resolveWithinWorkspace(workspaceRoot, file);
  return changeFile(abs, async (realPath) => {
    const original = await readTextToChange(realPath, file, mayShow);
    assertSeen(reads, [{ realPath, content: original, file }]);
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
  /** For a new file, if not the usual ones. */
  permissions?: number;
};

export async function applyPatch(
  workspaceRoot: string,
  input: ApplyPatchInput,
  { reads, mayShow = [] }: ToolOptions = {},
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
  function plan(
    file: string,
    before: string | null,
    after: string | null,
    permissions?: number,
  ) {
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
      ...(permissions === undefined ? {} : { permissions }),
    });
    return { abs, realPath };
  }

  // All of them first, so that one refusal can show every file.
  assertSeen(reads, await filesToChange(workspaceRoot, parsed.value, mayShow));
  for (const operation of parsed.value) {
    switch (operation.kind) {
      case "add": {
        const { abs } = plan(operation.path, null, operation.content);
        if (await exists(abs)) {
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
        const before = await mustReadAny(abs, operation.path, mayShow);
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
        const before = await mustRead(abs, operation.path, mayShow);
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
        // A secret stays one under its new name, as when a command moves it.
        const info = await stat(abs);
        const { abs: to } = plan(
          operation.moveTo,
          null,
          applied.value,
          hasSecretMark(info) ? info.mode & 0o7777 : undefined,
        );
        if (await exists(to)) {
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
    await commit(file, reads, mayShow);
  }
  return { files };
}

/** The files of a patch that exist and that it updates, moves or deletes. */
async function filesToChange(
  workspaceRoot: string,
  operations: readonly PatchOperation[],
  mayShow: readonly string[],
) {
  const files: Parameters<typeof assertSeen>[1][number][] = [];
  for (const { kind, path: file } of operations) {
    if (kind === "add") {
      continue;
    }
    const abs = resolveWithinWorkspace(workspaceRoot, file);
    files.push({
      realPath: realPathOf(abs),
      content: await (kind === "delete" ? mustReadAny : mustRead)(
        abs,
        file,
        mayShow,
      ),
      file,
    });
  }
  return files;
}

/**
 * Writes one planned file, unless it changed since it was read for the plan:
 * then the rest of the patch stops there.
 */
async function commit(
  { abs, shown, realPath, before, after, permissions }: PlannedFile,
  reads: FileReads | undefined,
  mayShow: readonly string[],
): Promise<void> {
  if (after !== null) {
    await mkdir(path.dirname(abs), { recursive: true });
  }
  await changeFile(abs, async (target) => {
    const now =
      after === null
        ? await mustReadAny(target, shown, mayShow)
        : await readTextToChangeOrNull(target, shown, mayShow);
    if (now !== before) {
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
    await replaceFile(target, after, permissions);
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

/** The text of a file that the patch changes. */
async function mustRead(
  abs: string,
  file: string,
  mayShow: readonly string[],
): Promise<string> {
  const content = await readTextToChangeOrNull(abs, file, mayShow);
  if (content === null) {
    throw new Error(`${file} doesn't exist. Nothing was changed.`);
  }
  return content;
}

/** Of one that it deletes, whatever is in it. */
async function mustReadAny(
  abs: string,
  file: string,
  mayShow: readonly string[],
): Promise<string> {
  if (!(await exists(abs))) {
    throw new Error(`${file} doesn't exist. Nothing was changed.`);
  }
  return (await readText(abs, file, mayShow)).text;
}

async function exists(abs: string): Promise<boolean> {
  try {
    await stat(abs);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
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
