import { realpathSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { isToolName, type ToolName } from "../tools/specs";
import { resolveWithinWorkspace } from "../workspace";

/** What each tool can change. A new tool has to be added here. */
const CHANGES = {
  read_file: "nothing",
  write_file: "its file",
  delete_file: "its file",
  edit_file: "its file",
  list_directory: "nothing",
  glob: "nothing",
  grep: "nothing",
  git_status: "nothing",
  git_diff: "nothing",
  // The project's hooks run too, and can change files.
  git_commit: "anything",
  git_push: "anything",
  bash: "anything",
} satisfies Record<ToolName, "nothing" | "its file" | "anything">;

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
  const parsed = fileInputSchema.safeParse(input);
  if (!parsed.success) {
    return null;
  }
  try {
    const named = resolveWithinWorkspace(root, parsed.data.path);
    // The tool writes through links, so the file that changes is the target.
    const target = realPathOf(named);
    const file = path.relative(root, target);
    const isInside =
      file !== "" && !file.startsWith("..") && !path.isAbsolute(file);
    return {
      files: isInside ? [file.split(path.sep).join("/")] : [],
      anything: false,
    };
  } catch {
    // Outside the Workspace: the tool itself refuses.
    return null;
  }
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
