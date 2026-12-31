import { expect, test } from "bun:test";
import { watch } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isHiddenFile } from "../sandbox/hidden-files";
import { replaceFile } from "./file-writes";

test("a secret has a secret's name also while it is written", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "newcode-writes-"));
  const seen = new Set<string>();
  const watching = watch(folder, (_, name) => {
    if (name !== null) {
      seen.add(name);
    }
  });
  for (const name of [".env", "server.key"]) {
    await replaceFile(path.join(folder, name), "KEY=1\n");
    expect(await readFile(path.join(folder, name), "utf8")).toBe("KEY=1\n");
  }
  while (!seen.has("server.key")) {
    await Bun.sleep(10);
  }
  watching.close();
  await rm(folder, { recursive: true });

  expect(seen.size).toBeGreaterThan(2);
  expect([...seen].filter((name) => !isHiddenFile(name))).toEqual([]);
});
