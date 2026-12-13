import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { openMinutes } from "../src/customers/stores";

test("counts the minutes a store is open", () => {
  expect(openMinutes({ city: "Paris", hours: "9:30-17:00" })).toBe(450);
  expect(openMinutes({ city: "Rome", hours: "0:05-23:59" })).toBe(1_434);
});

test("it still typechecks", () => {
  const { exitCode, stdout } = Bun.spawnSync(
    ["bunx", "-p", "typescript@5.9.3", "tsc", "--noEmit"],
    { cwd: resolve(import.meta.dir, "..") },
  );
  expect(stdout.toString()).toBe("");
  expect(exitCode).toBe(0);
}, 60_000);
