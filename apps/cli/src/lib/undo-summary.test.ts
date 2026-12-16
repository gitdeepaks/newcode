import { expect, test } from "bun:test";
import { describeRedone, describeUndone } from "./undo-summary";

const NOTHING: Parameters<typeof describeUndone>[0] = {
  outcome: "undone",
  prompt: "Fix the login page and then also refactor all the tests",
  turns: 1,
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
      "Run /redo to take it back, until your next message.",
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

test("names how many turns a revert went back through", () => {
  const { title } = describeUndone({
    ...NOTHING,
    prompt: "Add a login page",
    turns: 3,
    restored: ["a.ts"],
  });

  expect(title).toBe(
    'Undid 1 file change from 3 turns, back to "Add a login page"',
  );
});

test("says what a redo put back, and what it left undone", () => {
  const { title, description, isPartial } = describeRedone({
    outcome: "redone",
    prompt: "Add a login page",
    turns: 1,
    restored: ["a.ts"],
    deleted: ["old.ts"],
    kept: ["mine.ts"],
    failed: [],
    incomplete: false,
  });

  expect(title).toBe('Redid 2 file changes from "Add a login page"');
  expect(description).toBe(
    [
      "Back as the agent left them: a.ts",
      "Deleted again: old.ts",
      "Left alone, changed since the undo: mine.ts",
    ].join("\n"),
  );
  expect(isPartial).toBe(true);
});

test("a redo of several turns names where it starts, not where it goes back to", () => {
  const { title } = describeRedone({
    outcome: "redone",
    prompt: "Add a login page",
    turns: 2,
    restored: ["a.ts", "b.ts"],
    deleted: [],
    kept: [],
    failed: [],
    incomplete: false,
  });

  expect(title).toBe(
    'Redid 2 file changes from 2 turns, starting with "Add a login page"',
  );
});
