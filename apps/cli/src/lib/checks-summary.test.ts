import { expect, test } from "bun:test";
import type { UIMessage } from "ai";
import { type CheckRun, type Checks, NO_USAGE } from "newcode-ai";
import { describeChecks } from "./checks-summary";

const none = { paths: [], total: 0 };

function run(
  kind: CheckRun["kind"],
  outcome: CheckRun["outcome"],
  more: Partial<CheckRun> = {},
): CheckRun {
  return {
    kind,
    command: `bun run ${kind}`,
    folder: "",
    outcome,
    tests: null,
    problems: null,
    before: null,
    output: "",
    changed: none,
    changesKnown: true,
    ...more,
  };
}

function checks(runs: CheckRun[], more: Partial<Checks> = {}): Checks {
  return {
    runs,
    missing: [],
    notRun: null,
    mayHaveMissed: false,
    sentBack: false,
    sessionCredits: null,
    ...more,
  };
}

/** The line under a reply with these results, the model going on after each. */
function lineAfter(results: Checks[], sessionCredits?: number) {
  const message: Pick<UIMessage, "metadata" | "parts"> = {
    metadata: {
      usage: NO_USAGE,
      contextTokens: 0,
      compactionId: null,
      ...(sessionCredits === undefined ? {} : { sessionCredits }),
    },
    parts: results.flatMap((data) => [
      { type: "step-start" },
      { type: "text", text: "All done!" },
      { type: "data-checks", data },
    ]),
  };
  return describeChecks(message);
}

const tests = (passed: number, failed = 0, skipped = 0) => ({
  passed,
  failed,
  skipped,
});

test("a reply without checks has no line", () => {
  expect(lineAfter([])).toBeNull();
  expect(describeChecks({ parts: [{ type: "text", text: "Hi" }] })).toBeNull();
});

test("all passed, with what the project lacks", () => {
  expect(
    lineAfter([
      checks(
        [
          run("typecheck", "passed"),
          run("test", "passed", { tests: tests(12, 0, 2) }),
        ],
        { missing: ["lint"] },
      ),
    ]),
  ).toEqual({
    tone: "passed",
    text: "✓ Checked: bun run typecheck passed · bun run test: 12 passed, 2 skipped. No lint command found.",
  });
});

test.each<[string, Partial<CheckRun>, string]>([
  [
    "nothing to compare with",
    { before: null },
    "2 of 14 failed (may have been failing before this turn)",
  ],
  [
    "it passed before",
    { before: { outcome: "passed", problems: null } },
    "2 of 14 failed (new: it passed earlier in this session)",
  ],
  [
    "one is old",
    { before: { outcome: "failed", problems: 1 } },
    "2 of 14 failed (1 new; 1 test was already failing)",
  ],
  [
    "all are old",
    { before: { outcome: "failed", problems: 2 } },
    "2 of 14 failed (2 tests were already failing)",
  ],
  [
    "more failed before",
    { before: { outcome: "failed", problems: 5 } },
    "2 of 14 failed (2 tests were already failing)",
  ],
  [
    "no count before",
    { before: { outcome: "failed", problems: null } },
    "2 of 14 failed (it was already failing before this turn)",
  ],
])("a failure says whose it is when %s", (_, before, expected) => {
  const failed = run("test", "failed", {
    tests: tests(12, 2),
    problems: 2,
    ...before,
  });

  expect(lineAfter([checks([run("typecheck", "passed"), failed])])).toEqual({
    tone: "failed",
    text: `✗ Check failed: bun run test: ${expected} · bun run typecheck passed.`,
  });
});

test("a compiler's old errors are counted too, and folders are named", () => {
  const failed = run("typecheck", "failed", {
    folder: "packages/a",
    problems: 3,
    before: { outcome: "failed", problems: 1 },
  });

  expect(lineAfter([checks([failed])])?.text).toBe(
    "✗ Check failed: bun run typecheck (in packages/a) failed with 3 errors (2 new; 1 error was already there).",
  );
});

test("running out of time never reads as a failure, or as a pass", () => {
  const line = lineAfter([
    checks([
      run("lint", "passed"),
      run("typecheck", "timed-out"),
      run("test", "no-time"),
    ]),
  ]);

  expect(line).toEqual({
    tone: "unchecked",
    text: "! Not fully checked: bun run typecheck timed out after 2 minutes, not verified · bun run test not run, the time was up · bun run lint passed.",
  });
  expect(line?.text).not.toContain("fail");
});

test.each<[CheckRun["outcome"], string]>([
  ["skipped", "bun run test skipped"],
  ["no-tests", "bun run test found no tests to run"],
  ["not-installed", "bun run test not run, a program it needs isn't installed"],
])("%s is not checked", (outcome, expected) => {
  expect(lineAfter([checks([run("test", outcome)])])).toEqual({
    tone: "unchecked",
    text: `! Not checked: ${expected}.`,
  });
});

test("files a check changed are named, with how to undo that", () => {
  const paths = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"];
  const fixed = run("lint", "passed", { changed: { paths, total: 6 } });

  expect(lineAfter([checks([fixed])])?.text).toBe(
    "✓ Checked: bun run lint passed. bun run lint changed 6 files: a.ts, b.ts, c.ts, d.ts, e.ts, and 1 more (/undo puts them back).",
  );
});

test("what couldn't be seen is said", () => {
  const { text } =
    lineAfter([
      checks([run("lint", "passed", { changesKnown: false })], {
        mayHaveMissed: true,
      }),
    ]) ?? {};

  expect(text).toContain("couldn't be recorded");
  expect(text).toContain("some may be unchecked");
});

test.each<[number | undefined, string]>([
  [8, "2 fix rounds cost 3 credits."],
  [6, "2 fix rounds cost 1 credit."],
  [5, "2 fix rounds cost less than 1 credit."],
  [undefined, "2 fix rounds."],
])("the line ends with what the fix rounds cost", (total, expected) => {
  const failed = (sessionCredits: number) =>
    checks([run("test", "failed")], { sentBack: true, sessionCredits });
  const line = lineAfter(
    [failed(5), failed(6), checks([run("test", "passed")])],
    total,
  );

  expect(line).toEqual({
    tone: "passed",
    text: `✓ Checked: bun run test passed. ${expected}`,
  });
});

test("a round the server refused isn't counted", () => {
  const failed = checks([run("test", "failed")], {
    sentBack: true,
    sessionCredits: 5,
  });

  expect(lineAfter([failed], 5)?.text).not.toContain("fix round");
});
