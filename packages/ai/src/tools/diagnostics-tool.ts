import path from "node:path";
import { filesChangedBy } from "../checkpoints/tool-files";
import type { Diagnostics } from "../diagnostics/diagnostics";
import { resolveWithinWorkspace } from "../workspace";
import type { ToolOptions } from "./definition";
import type { DiagnosticsInput, DiagnosticsOutput } from "./specs";

/** How long a check of a whole project may take. */
const TIME_LIMIT_MS = 60_000;

export async function diagnostics(
  workspaceRoot: string,
  input: DiagnosticsInput,
  { diagnostics: finder, signal }: ToolOptions = {},
): Promise<DiagnosticsOutput> {
  if (finder === undefined) {
    throw new Error("Type checking isn't available here.");
  }
  const limit = AbortSignal.timeout(TIME_LIMIT_MS);
  return finder.check(
    resolveWithinWorkspace(workspaceRoot, input.path ?? "."),
    signal === undefined ? limit : AbortSignal.any([signal, limit]),
  );
}

const REPORTS_ERRORS: ReadonlySet<string> = new Set([
  "edit_file",
  "multi_edit",
  "write_file",
  "apply_patch",
]);

/**
 * Adds the type errors now in the files a tool call changed to its output, so
 * the model sees them without asking. Left out when they can't be had.
 */
export async function withDiagnostics(
  {
    workspaceRoot,
    diagnostics: finder,
    signal,
  }: {
    workspaceRoot: string;
    diagnostics: Diagnostics | undefined;
    signal: AbortSignal | undefined;
  },
  name: string,
  input: unknown,
  output: unknown,
): Promise<unknown> {
  if (
    finder === undefined ||
    !REPORTS_ERRORS.has(name) ||
    typeof output !== "object"
  ) {
    return output;
  }
  const changed = filesChangedBy(workspaceRoot, name, input);
  const found =
    changed === null
      ? null
      : await finder.afterEdit(changed.files.map(path.normalize), signal);
  return found === null ? output : { ...output, diagnostics: found };
}
