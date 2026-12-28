import { realpathSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { parsePatch, pathsOfPatch } from "../edits/patch";
import { applyPatchInput, isToolName, type ToolName } from "../tools/specs";
import { resolveWithinWorkspace } from "../workspace";

/** What each tool can change. A new tool has to be added here. */
const CHANGES = {
  read_file: "nothing",
  write_file: "its file",
  delete_file: "its file",
  edit_file: "its file",
  multi_edit: "its file",
  apply_patch: "the files of its patch",
  list_directory: "nothing",
  glob: "nothing",
  grep: "nothing",
  git_status: "nothing",
  git_diff: "nothing",
  diagnostics: "nothing",
  // The project's hooks run too, and can change files.
  git_commit: "anything",
  git_push: "anything",
  bash: "anything",
  // What a command left running changes isn't recorded (ADR-0019).
  bash_output: "nothing",
  todo_write: "nothing",
  question: "nothing",
  // Each of the subagent's own calls is recorded (ADR-0002).
  task: "nothing",
} satisfies Record<
  ToolName,
  "nothing" | "its file" | "the files of its patch" | "anything"
>;

/** Whether any call of the tool can change files. */
export function canChangeFiles(tool: ToolName): boolean {
  return CHANGES[tool] !== "nothing";
}

const fileInputSchema = z.object({ path: z.string() });

/**
 * The files a tool call says it will change, from the Workspace root. Null
 * when it changes nothing; `anything` when it can change others too.
 */
export function filesChangedBy(
  root: string,
  tool: string,
  input: unknown,
): { files: string[]; anything: boolean } | null {
  if (!isToolName(tool) || CHANGES[tool] === "nothing") {
    return null;
  }
  if (CHANGES[tool] === "anything") {
    return { files: [], anything: true };
  }
  const targets = writeTargets(root, tool, input);
  return targets === null
    ? null
    : { files: targets.filter(isInside), anything: false };
}

/**
 * The files that a file tool's call writes to, from the Workspace root, links
 * followed. One can lead out of it (`isInside`): the tools go by the name.
 * Null for other tools, and for a call that the tool itself refuses.
 */
export function writeTargets(
  root: string,
  tool: string,
  input: unknown,
): string[] | null {
  const named = isToolName(tool) ? namedPaths(tool, input) : null;
  if (named === null) {
    return null;
  }
  try {
    const files = named.map((each) =>
      path
        .relative(root, realPathOf(resolveWithinWorkspace(root, each)))
        .split(path.sep)
        .join("/"),
    );
    return [...new Set(files)].sort();
  } catch {
    // It names a path outside the Workspace.
    return null;
  }
}

/** Whether a path from the Workspace root is one in it. */
export const isInside = (file: string): boolean =>
  file !== "" &&
  file !== ".." &&
  !file.startsWith("../") &&
  !path.isAbsolute(file);

/** The paths a file tool's input names; null if it can't be read. */
function namedPaths(tool: ToolName, input: unknown): string[] | null {
  if (CHANGES[tool] === "nothing" || CHANGES[tool] === "anything") {
    return null;
  }
  if (CHANGES[tool] === "the files of its patch") {
    const parsed = applyPatchInput.safeParse(input);
    const operations = parsed.success ? parsePatch(parsed.data.patch) : null;
    return operations?.ok === true ? pathsOfPatch(operations.value) : null;
  }
  const parsed = fileInputSchema.safeParse(input);
  return parsed.success ? [parsed.data.path] : null;
}

/** The real path of a file whose last folders may not exist yet. */
export function realPathOf(filePath: string): string {
  try {
    return realpathSync(filePath);
  } catch {
    const parent = path.dirname(filePath);
    return parent === filePath
      ? filePath
      : path.join(realPathOf(parent), path.basename(filePath));
  }
}
