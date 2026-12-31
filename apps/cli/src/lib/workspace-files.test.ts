import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findFiles, listFiles } from "./workspace-files";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "newcode-files-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const make = (...paths: string[]) =>
  Promise.all(paths.map((path) => Bun.write(join(root, path), "")));
const paths = (files: { path: string }[]) => files.map(({ path }) => path);

test("folders first, then files, without what nobody means", async () => {
  await make(
    "b.ts",
    "a.ts",
    "src/deep/c.ts",
    ".env.example",
    "node_modules/x/index.js",
    "src/node_modules/y/index.js",
    ".git/config",
    "dist/index.js",
  );
  await symlink(root, join(root, "loop"));
  expect(paths(await listFiles(root))).toEqual([
    "src/",
    "src/deep/",
    ".env.example",
    "a.ts",
    "b.ts",
    "src/deep/c.ts",
  ]);
});

test("where there are too many, the nearest are kept", async () => {
  await make("a/deep/1.ts", "a/deep/2.ts", "a/deep/3.ts", "z.ts");
  expect(paths(await listFiles(root, 3))).toEqual(["a/", "a/deep/", "z.ts"]);
});

test("a folder that isn't there has no files", async () => {
  expect(await listFiles(join(root, "gone"))).toEqual([]);
});

test("a name that begins with it comes before one that only has it", async () => {
  await make("log/other.ts", "src/catalog.ts", "src/Login.ts", "src/a.ts");
  await mkdir(join(root, "empty"));
  const files = await listFiles(root);
  expect(paths(findFiles(files, "log", 10))).toEqual([
    "log/",
    "src/Login.ts",
    "src/catalog.ts",
    "log/other.ts",
  ]);
  expect(paths(findFiles(files, "log", 2))).toEqual(["log/", "src/Login.ts"]);
  expect(findFiles(files, "zebra", 10)).toEqual([]);
  expect(paths(findFiles(files, "", 1))).toEqual(["empty/"]);
});
