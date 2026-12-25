import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFileReads, createRunTool } from "../client";
import type { FileReads } from "../edits/file-reads";
import { withoutShownFiles } from "./assert-seen";

let workspace: string;
let reads: FileReads;
let runTool: ReturnType<typeof createRunTool>;

beforeEach(async () => {
  workspace = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-seen-")),
  );
  reads = createFileReads();
  runTool = createRunTool({
    workspaceRoot: workspace,
    mode: "build",
    sandbox: { isOn: false, reason: "tests" },
    reads,
  });
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

const write = (file: string, text: string) =>
  Bun.write(path.join(workspace, file), text);
const onDisk = (file: string) => Bun.file(path.join(workspace, file)).text();

/** What the model gets for a call that is refused. */
async function refusalOf(tool: string, input: object): Promise<string> {
  try {
    await runTool(tool, input);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error(`${tool} was not refused`);
}

const update = (file: string, from: string, to: string) =>
  `*** Update File: ${file}\n@@\n-${from}\n+${to}\n`;
const patch = (...sections: string[]) => ({
  patch: `*** Begin Patch\n${sections.join("")}*** End Patch`,
});

const SHOWN = "Don't call read_file for what is below";
const changes: [string, object][] = [
  ["edit_file", { path: "a.ts", oldString: "one", newString: "1" }],
  [
    "multi_edit",
    { path: "a.ts", edits: [{ oldString: "one", newString: "1" }] },
  ],
  ["write_file", { path: "a.ts", content: "1\ntwo\n" }],
  ["apply_patch", patch(update("a.ts", "one", "1"))],
];

test.each(changes)(
  "%s of an unread file is refused with its text, and works when sent again",
  async (tool, input) => {
    await write("a.ts", "one\ntwo\n");

    const refusal = await refusalOf(tool, input);

    expect(refusal).toStartWith(
      "You hadn't read a.ts yet. Nothing was changed.",
    );
    expect(refusal).toContain(SHOWN);
    expect(refusal).toEndWith("a.ts\n1\tone\n2\ttwo\n3\t");
    expect(await onDisk("a.ts")).toBe("one\ntwo\n");

    reads.startRequest();
    await runTool(tool, input);
    expect(await onDisk("a.ts")).toBe("1\ntwo\n");
  },
);

test.each(changes)(
  "%s of a file the user changed since is refused with what it is now",
  async (tool, input) => {
    await write("a.ts", "one\ntwo\n");
    await runTool("read_file", { path: "a.ts" });
    await write("a.ts", "one\ntwo\nmine\n");

    const refusal = await refusalOf(tool, input);

    expect(refusal).toStartWith("a.ts changed since you last read it");
    expect(refusal).toEndWith("a.ts\n1\tone\n2\ttwo\n3\tmine\n4\t");
    expect(await onDisk("a.ts")).toBe("one\ntwo\nmine\n");
  },
);

test("a second change in the same step is refused too: it was written before the text was there", async () => {
  await write("a.ts", "one\ntwo\n");
  await refusalOf("edit_file", {
    path: "a.ts",
    oldString: "one",
    newString: "1",
  });

  const second = { path: "a.ts", content: "all mine\n" };
  const refusal = await refusalOf("write_file", second);

  expect(refusal).toContain("a.ts is in an earlier result of this step");
  expect(refusal).not.toContain("1\tone");
  expect(await onDisk("a.ts")).toBe("one\ntwo\n");
  reads.startRequest();
  await runTool("write_file", second);
});

test("a change the user makes after the refusal is still protected", async () => {
  await write("a.ts", "one\n");
  const edit = { path: "a.ts", oldString: "one", newString: "1" };
  await refusalOf("edit_file", edit);
  await write("a.ts", "one\nmine\n");
  reads.startRequest();

  expect(await refusalOf("edit_file", edit)).toContain("2\tmine");
  expect(await onDisk("a.ts")).toBe("one\nmine\n");
});

test.each([
  ["too many lines", "x\n".repeat(200)],
  ["too much text", `${"x".repeat(100)}\n`.repeat(70)],
  ["one long line", "x".repeat(7_000)],
])(
  "a file read_file wouldn't give whole is not shown, and stays unread: %s",
  async (_, text) => {
    await write("big.ts", text);
    const input = { path: "big.ts", content: "new\n" };
    const refusal =
      "Read big.ts with read_file before changing it. Nothing was changed.";

    expect(await refusalOf("write_file", input)).toBe(refusal);
    reads.startRequest();
    expect(await refusalOf("write_file", input)).toBe(refusal);
    expect(await onDisk("big.ts")).toBe(text);
  },
);

test("a patch shows its unread files up to one limit for all of them", async () => {
  const text = `one\n${"x".repeat(90)}\n`.concat(
    `${"y".repeat(90)}\n`.repeat(29),
  );
  for (const file of ["a.ts", "b.ts", "c.ts", "seen.ts"]) {
    await write(file, text);
  }
  await runTool("read_file", { path: "seen.ts" });
  const input = patch(
    update("seen.ts", "one", "1"),
    update("a.ts", "one", "1"),
    update("b.ts", "one", "1"),
    update("c.ts", "one", "1"),
  );

  const refusal = await refusalOf("apply_patch", input);

  // Each is 2.7 KB, so two fit in the 6 KB of a read_file.
  const [message = "", shown = ""] = refusal.split(SHOWN);
  // The model is told to read only what it isn't shown.
  expect(message.trim().split("\n")).toEqual([
    "You hadn't read a.ts yet. Nothing was changed.",
    "You hadn't read b.ts yet. Nothing was changed.",
    "Read c.ts with read_file before changing it. Nothing was changed.",
  ]);
  expect(shown).toContain("\n\na.ts\n1\tone");
  expect(shown).toContain("\n\nb.ts\n1\tone");
  expect(shown).not.toContain("c.ts");
  expect(refusal.length).toBeLessThan(6_144 + 1_000);
  for (const file of ["a.ts", "b.ts", "c.ts", "seen.ts"]) {
    expect(await onDisk(file)).toBe(text);
  }

  reads.startRequest();
  expect(await refusalOf("apply_patch", input)).toStartWith(
    "You hadn't read c.ts yet",
  );
});

test("what is kept and shown of a refusal has none of the file", async () => {
  await write("a.ts", "secret plan\n");
  const refusal = await refusalOf("write_file", {
    path: "a.ts",
    content: "new\n",
  });

  expect(withoutShownFiles(refusal)).toBe(
    "You hadn't read a.ts yet. Nothing was changed.",
  );
  expect(withoutShownFiles("oldString not found in a.ts")).toBe(
    "oldString not found in a.ts",
  );
});
