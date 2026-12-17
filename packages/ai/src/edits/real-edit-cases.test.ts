import { expect, test } from "bun:test";
import { z } from "zod";
import { applyEdits } from "./edit-engine";

/**
 * Real edits an exact matcher would have failed, recorded in eval runs and
 * added by `evals/src/collect-edit-cases.ts`. Each expects what a reviewer
 * agreed was right: the file after the edit, or a refusal and its kind.
 */
const cases = z
  .array(
    z.object({
      source: z.string(),
      path: z.string(),
      before: z.string(),
      edits: z.array(
        z.object({
          oldString: z.string(),
          newString: z.string(),
          replaceAll: z.boolean().optional(),
        }),
      ),
      expected: z.union([
        z.object({ content: z.string() }),
        z.object({ refused: z.enum(["not_found", "ambiguous"]) }),
      ]),
    }),
  )
  .parse(
    await Bun.file(new URL("./real-edit-cases.json", import.meta.url)).json(),
  );

test.each(cases)("$source: $path", ({ before, edits, expected }) => {
  const result = applyEdits(before, edits);

  if ("content" in expected) {
    expect(result.ok && result.value.content).toBe(expected.content);
  } else {
    expect(result.ok ? "applied" : result.error.kind).toBe(expected.refused);
  }
});
