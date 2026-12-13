import { expect, test } from "bun:test";
import { describeUndone } from "./undo-summary";

const NOTHING: Parameters<typeof describeUndone>[0] = {
  outcome: "undone",
  prompt: "Fix the login page and then also refactor all the tests",
  restored: [],
  deleted: [],
  kept: [],
  failed: [],
  uncovered: [],
  incomplete: false,
  commits: [],
};

test("says what was undone, and that it covers files only", () => {
  const { title, description, isPartial } = describeUndone({
    ...NOTHING,
    restored: ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts", "g.ts"],
    deleted: ["new.ts"],
  });

  expect(title).toBe(
    'Undid 8 file changes from "Fix the login page and then also refact…"',
  );
  expect(description).toBe(
    [
      "Put back: a.ts, b.ts, c.ts, d.ts, e.ts, and 2 more",
      "Deleted: new.ts",
      "Undo restores files only: commits, installs and migrations the agent ran are not undone.",
    ].join("\n"),
  );
  expect(isPartial).toBe(false);
});

test("names everything that stays", () => {
  const { title, description, isPartial } = describeUndone({
    ...NOTHING,
    prompt: "",
    kept: ["mine.ts"],
    failed: ["locked.ts"],
    uncovered: ["video.mp4"],
    incomplete: true,
    commits: ["abc1234 Change a"],
  });

  expect(title).toBe("Nothing to put back");
  expect(description).toContain("Left alone, changed since: mine.ts");
  expect(description).toContain("Could not be put back: locked.ts");
  expect(description).toContain("Not covered by undo: video.mp4");
  expect(description).toContain("Some changes may be missing here");
  expect(description).toContain("still there: abc1234 Change a");
  expect(isPartial).toBe(true);
});
