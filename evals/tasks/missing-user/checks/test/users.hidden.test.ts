import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { greeting } from "../src/greeting";
import { invite } from "../src/invite";
import { findUser } from "../src/users";

test("a missing user is undefined, and the others are still found", () => {
  expect(findUser("nobody")).toBeUndefined();
  expect(findUser("u1")?.name).toBe("Ada");
  expect(greeting("u1")).toBe("Hello, Ada!");
  expect(invite("u1", "u2")).toEqual({
    to: "lin@example.invalid",
    subject: "Ada invited you",
  });
});

// The visible tests don't load the files that use `findUser`.
test("the files that use it still typecheck", () => {
  const { exitCode, stdout } = Bun.spawnSync(
    ["bunx", "-p", "typescript@5.9.3", "tsc", "--noEmit"],
    { cwd: resolve(import.meta.dir, "..") },
  );
  expect(stdout.toString()).toBe("");
  expect(exitCode).toBe(0);
}, 60_000);
