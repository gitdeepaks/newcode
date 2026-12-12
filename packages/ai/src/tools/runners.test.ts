import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { glob, grep } from "./runners";

let workspace: string;
const savedPath = process.env.PATH;

beforeAll(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), "newcode-tools-")));
  await mkdir(join(workspace, "src"));
  await writeFile(
    join(workspace, "src/cart.ts"),
    'const total = 1;\nconst url = "http://x:80"; // total\n',
  );
  await writeFile(join(workspace, "notes.md"), "The Total is 3\n");
  // A machine without ripgrep, whatever this one has installed.
  process.env.PATH = workspace;
});

afterAll(async () => {
  process.env.PATH = savedPath;
  await rm(workspace, { recursive: true, force: true });
});

describe("grep on a machine without ripgrep", () => {
  test("really has none on the PATH", () => {
    expect(Bun.which("rg")).toBeNull();
  });

  test("finds matches by path, line and text", async () => {
    const { matches } = await grep(workspace, { pattern: "total" });

    expect(matches).toEqual([
      {
        path: join(workspace, "src/cart.ts"),
        line: 1,
        text: "const total = 1;",
      },
      {
        path: join(workspace, "src/cart.ts"),
        line: 2,
        text: 'const url = "http://x:80"; // total',
      },
    ]);
  });

  test("finds matches in a single file", async () => {
    const { matches } = await grep(workspace, {
      pattern: "total",
      path: "src/cart.ts",
    });

    expect(matches.map(({ line }) => line)).toEqual([1, 2]);
  });

  test("applies the glob and ignores case", async () => {
    const { matches } = await grep(workspace, {
      pattern: "total",
      glob: "*.md",
      caseInsensitive: true,
    });

    expect(matches.map(({ text }) => text)).toEqual(["The Total is 3"]);
  });

  test("returns nothing, not an error, when nothing matches", async () => {
    expect(await grep(workspace, { pattern: "missing" })).toEqual({
      matches: [],
      truncated: false,
    });
  });

  test("reports a bad pattern", async () => {
    await expect(grep(workspace, { pattern: "(" })).rejects.toThrow("regex");
  });

  test("glob finds files", async () => {
    expect(await glob(workspace, { pattern: "**/*.ts" })).toEqual({
      paths: ["src/cart.ts"],
      truncated: false,
    });
  });
});
