import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { editFileInput, multiEditInput } from "newcode-ai";
import { z } from "zod";

/**
 * An edit an exact matcher would have failed: its `oldString` was matched
 * loosely, or not at all. Kept with the file as the model saw it, so the
 * real cases can become the edit engine's fixture
 * (`packages/ai/src/edits/failed-edits.test.ts`).
 */
export type EditCase = {
  tool: "edit_file" | "multi_edit";
  path: string;
  before: string;
  edits: { oldString: string; newString: string; replaceAll?: boolean }[];
  outcome:
    | { applied: true; matchedBy: string[]; after: string }
    | { applied: false; error: string };
};

type RunTool = (name: string, input: unknown) => Promise<unknown>;

const appliedOutput = z.object({ matchedBy: z.array(z.string()) });

/** Refusals that are about matching, not about reads or paths. */
const MATCH_ERROR = /^oldString (not found|matches \d+ places)/;

/**
 * Runs tools as `runTool` does, and adds to `cases` every edit an exact
 * matcher would have failed.
 */
export function recordEditCases(
  runTool: RunTool,
  workDir: string,
  cases: EditCase[],
): RunTool {
  return async (name, input) => {
    const edit = editOf(name, input);
    if (edit === null) {
      return runTool(name, input);
    }
    const before = await readFile(resolve(workDir, edit.path), "utf8").catch(
      () => null,
    );
    try {
      const output = await runTool(name, input);
      const applied = appliedOutput.safeParse(output);
      if (
        before !== null &&
        applied.success &&
        applied.data.matchedBy.some((by) => by !== "exact")
      ) {
        cases.push({
          ...edit,
          before,
          outcome: {
            applied: true,
            matchedBy: applied.data.matchedBy,
            after: await readFile(resolve(workDir, edit.path), "utf8"),
          },
        });
      }
      return output;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (before !== null && MATCH_ERROR.test(message)) {
        cases.push({
          ...edit,
          before,
          outcome: { applied: false, error: message },
        });
      }
      throw error;
    }
  };
}

function editOf(
  name: string,
  input: unknown,
): Pick<EditCase, "tool" | "path" | "edits"> | null {
  if (name === "edit_file") {
    const parsed = editFileInput.safeParse(input);
    if (!parsed.success) {
      return null;
    }
    const { path, ...edit } = parsed.data;
    return { tool: name, path, edits: [withoutUndefined(edit)] };
  }
  if (name === "multi_edit") {
    const parsed = multiEditInput.safeParse(input);
    return parsed.success
      ? {
          tool: name,
          path: parsed.data.path,
          edits: parsed.data.edits.map(withoutUndefined),
        }
      : null;
  }
  return null;
}

function withoutUndefined(edit: {
  oldString: string;
  newString: string;
  replaceAll?: boolean | undefined;
}): EditCase["edits"][number] {
  const { oldString, newString, replaceAll } = edit;
  return replaceAll === undefined
    ? { oldString, newString }
    : { oldString, newString, replaceAll };
}
