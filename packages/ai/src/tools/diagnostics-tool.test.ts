import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFileReads, createGuardedRunTool } from "../client";
import { createDiagnostics } from "../diagnostics/diagnostics";
import type { DiagnosticsResult } from "../diagnostics/provider";
import { createPermissions } from "../permissions/permissions";
import { modelOutputOf } from "./registry";

let workspace: string;

beforeEach(async () => {
  workspace = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-after-edit-")),
  );
  await writeFile(path.join(workspace, "tsconfig.json"), "{}");
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

/**
 * The tools as the CLI runs them, with a type checker that says `errors` of
 * every file. `events` has what happened, in order.
 */
function guarded(check: () => DiagnosticsResult | Promise<DiagnosticsResult>) {
  const events: string[] = [];
  const runTool = createGuardedRunTool({
    workspaceRoot: workspace,
    mode: "build",
    sandbox: { isOn: false, reason: "tests" },
    reads: createFileReads(),
    repeatedCalls: null,
    checkpoints: {
      async record(name, _input, run) {
        const output = await run();
        events.push(`recorded ${name}`);
        return output;
      },
    },
    permissions: createPermissions({
      workspaceRoot: workspace,
      rules: () => [],
      ask: async () => ({ allow: "once" }),
      sandboxed: true,
    }),
    diagnostics: createDiagnostics({
      workspaceRoot: workspace,
      sandbox: { isOn: false, reason: "tests" },
      mayRunProjectCode: () => false,
      afterEditMs: 100,
      providers: [
        {
          name: "fake",
          async check({ files }) {
            events.push(
              `checked ${files?.map((each) => path.basename(each)).join(", ")}`,
            );
            return check();
          },
          close() {},
        },
      ],
    }),
  });
  return { runTool, events };
}

const oneError = (): DiagnosticsResult => ({
  ok: true,
  errors: [
    {
      file: path.join(workspace, "a.ts"),
      line: 1,
      column: 14,
      code: "TS2322",
      message: "Type 'number' is not assignable to type 'string'.",
    },
  ],
});

test("an edit's result tells the model of the errors now in the file", async () => {
  const { runTool, events } = guarded(oneError);
  const input = { path: "a.ts", content: "export const a: string = 1;\n" };

  const output = await runTool("write_file", input);

  expect(events).toEqual(["recorded write_file", "checked a.ts"]);
  expect(output).toMatchObject({ diagnostics: { total: 1 } });
  expect(modelOutputOf("write_file", output)).toMatchObject({
    value: expect.stringContaining(
      "1 type error:\na.ts:1:14 TS2322 Type 'number' is not assignable to type 'string'.",
    ),
  });
});

test("a patch is checked once, for all its files but the deleted ones", async () => {
  await writeFile(path.join(workspace, "old.ts"), "");
  const { runTool, events } = guarded(() => ({ ok: true, errors: [] }));
  await runTool("read_file", { path: "old.ts" });
  const patch = [
    "*** Begin Patch",
    "*** Add File: a.ts",
    "+export {};",
    "*** Add File: b.ts",
    "+export {};",
    "*** Delete File: old.ts",
    "*** End Patch",
  ].join("\n");

  const output = await runTool("apply_patch", { patch });

  expect(events.at(-1)).toBe("checked a.ts, b.ts");
  expect(output).toMatchObject({ diagnostics: { total: 0 } });
});

test("an edit that can't be checked in time succeeds without a word of it", async () => {
  const { runTool } = guarded(async () => {
    await Bun.sleep(150);
    return { ok: false, reason: "too slow" };
  });

  const output = await runTool("write_file", { path: "a.ts", content: "x" });

  expect(output).not.toHaveProperty("diagnostics");
  expect(await readFile(path.join(workspace, "a.ts"), "utf8")).toBe("x");
});

test("a call after the user stopped the turn changes nothing", async () => {
  const { runTool, events } = guarded(oneError);

  await expect(
    runTool(
      "write_file",
      { path: "a.ts", content: "x" },
      { signal: AbortSignal.abort() },
    ),
  ).rejects.toThrow("Not run. The user stopped the turn.");
  expect(events).toEqual([]);
});
