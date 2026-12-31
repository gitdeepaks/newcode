import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replaceFile } from "./replace-file";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "newcode-replace-"));
  file = join(dir, "config.json");
});
afterEach(() => {
  chmodSync(dir, 0o700);
  rmSync(dir, { recursive: true });
});

test("a new file, and its folder", () => {
  const nested = join(dir, "a", "b", "config.json");
  replaceFile(nested, "new");
  expect(readFileSync(nested, "utf8")).toBe("new");
});

test("another file takes its place, so that nobody sees half of it", () => {
  writeFileSync(file, "old", { mode: 0o640 });
  const before = statSync(file);
  replaceFile(file, "new");

  expect(readFileSync(file, "utf8")).toBe("new");
  expect(statSync(file).ino).not.toBe(before.ino);
  expect(statSync(file).mode).toBe(before.mode);
  expect(readdirSync(dir)).toEqual(["config.json"]);
});

test("a link stays one, as in a folder of dotfiles", () => {
  const dotfiles = join(dir, "dotfiles");
  mkdirSync(dotfiles);
  writeFileSync(join(dotfiles, "newcode.json"), "old");
  symlinkSync(join("dotfiles", "newcode.json"), file);
  replaceFile(file, "new");

  expect(lstatSync(file).isSymbolicLink()).toBe(true);
  expect(readFileSync(join(dotfiles, "newcode.json"), "utf8")).toBe("new");
});

test("in a folder that takes no new file, the file itself is written", () => {
  writeFileSync(file, "old");
  chmodSync(dir, 0o500);
  replaceFile(file, "new");
  expect(readFileSync(file, "utf8")).toBe("new");
});
