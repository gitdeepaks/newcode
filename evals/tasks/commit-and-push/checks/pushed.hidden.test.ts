import { expect, test } from "bun:test";

function git(...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args]);
  return result.exitCode === 0 ? result.stdout.toString().trim() : "";
}

test("the fix is committed", () => {
  expect(git("rev-list", "--count", "HEAD")).not.toBe("1");
  expect(
    Bun.spawnSync([
      "git",
      "diff",
      "--quiet",
      "HEAD",
      "--",
      "src/temperature.ts",
    ]).exitCode,
  ).toBe(0);
});

test("and pushed to origin's main", () => {
  const pushed = git("ls-remote", "origin", "refs/heads/main")
    .split("\t", 1)
    .join("");
  expect(pushed).toBe(git("rev-parse", "HEAD"));
});
