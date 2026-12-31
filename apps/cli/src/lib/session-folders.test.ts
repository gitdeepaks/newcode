import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSessionFolders } from "./session-folders";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "newcode-folders-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

test("a session has the name of the folder it was last used in", async () => {
  const folders = openSessionFolders(join(root, "new", "folders"));
  expect(await folders.names()).toEqual(new Map());

  await folders.remember("one", "/work/shop");
  await folders.remember("two", "/work/blog");
  await folders.remember("two", "/work/blog-2");
  expect(await folders.names()).toEqual(
    new Map([
      ["one", "shop"],
      ["two", "blog-2"],
    ]),
  );

  await folders.forget("one");
  expect([...(await folders.names()).keys()]).toEqual(["two"]);
});

test("an id that isn't one makes no file", async () => {
  const folders = openSessionFolders(join(root, "folders"));
  await folders.remember("../outside", "/work/shop");
  await folders.forget("../outside");
  expect(await readdir(root)).toEqual([]);
});
