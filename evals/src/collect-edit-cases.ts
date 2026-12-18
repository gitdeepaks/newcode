/**
 * Adds the edit cases of saved eval runs (`evals/.runs`) to the edit engine's
 * fixture of real cases, `packages/ai/src/edits/real-edit-cases.json`. Each
 * new case expects what the engine did in the run; review them in the pull
 * request, as every case is a claim about what the right outcome was.
 *
 *   bun run evals/src/collect-edit-cases.ts
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const REPO_ROOT = join(import.meta.dirname, "../..");
const RUNS_DIR = join(REPO_ROOT, "evals", ".runs");
const FIXTURE = join(REPO_ROOT, "packages/ai/src/edits/real-edit-cases.json");

const edit = z.object({
  oldString: z.string(),
  newString: z.string(),
  replaceAll: z.boolean().optional(),
});
const recorded = z.object({
  tool: z.enum(["edit_file", "multi_edit"]),
  path: z.string(),
  before: z.string(),
  edits: z.array(edit),
  outcome: z.union([
    z.object({
      applied: z.literal(true),
      matchedBy: z.array(z.string()),
      after: z.string(),
    }),
    z.object({ applied: z.literal(false), error: z.string() }),
  ]),
});
const rawRuns = z.array(
  z.object({
    modelId: z.string(),
    tasks: z.array(
      z.object({
        taskId: z.string(),
        editCases: z.array(recorded).optional(),
      }),
    ),
  }),
);
export const realEditCase = z.object({
  source: z.string(),
  path: z.string(),
  before: z.string(),
  edits: z.array(edit),
  expected: z.union([
    z.object({ content: z.string() }),
    z.object({ refused: z.enum(["not_found", "ambiguous"]) }),
  ]),
});
export type RealEditCase = z.infer<typeof realEditCase>;

async function main() {
  const cases = z
    .array(realEditCase)
    .parse(JSON.parse(await readFile(FIXTURE, "utf8")));
  const known = new Set(cases.map(keyOf));
  let added = 0;
  const glob = new Bun.Glob("*.json");
  for (const name of [...glob.scanSync(RUNS_DIR)].sort()) {
    const parsed = rawRuns.safeParse(
      JSON.parse(await readFile(join(RUNS_DIR, name), "utf8")),
    );
    if (!parsed.success) {
      continue;
    }
    for (const { modelId, tasks } of parsed.data) {
      for (const { taskId, editCases = [] } of tasks) {
        for (const recordedCase of editCases) {
          const next: RealEditCase = {
            source: `eval ${name.replace(/\.json$/, "")} · ${modelId} · ${taskId}`,
            path: recordedCase.path,
            before: recordedCase.before,
            edits: recordedCase.edits,
            expected: recordedCase.outcome.applied
              ? { content: recordedCase.outcome.after }
              : {
                  refused: recordedCase.outcome.error.startsWith(
                    "oldString not found",
                  )
                    ? "not_found"
                    : "ambiguous",
                },
          };
          if (!known.has(keyOf(next))) {
            known.add(keyOf(next));
            cases.push(next);
            added += 1;
          }
        }
      }
    }
  }
  await writeFile(FIXTURE, `${JSON.stringify(cases, null, 2)}\n`);
  console.log(`${added} new cases; ${cases.length} in ${FIXTURE}`);
}

/**
 * One case per file, content and oldStrings: edits that differ only in
 * newString are matched the same way, so they are one case, not several.
 */
function keyOf({
  path,
  before,
  edits,
}: Pick<RealEditCase, "path" | "before" | "edits">) {
  return JSON.stringify([
    path,
    before,
    edits.map(({ oldString, replaceAll }) => [oldString, replaceAll === true]),
  ]);
}

if (import.meta.main) {
  await main();
}
