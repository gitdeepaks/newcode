import { expect, test } from "bun:test";
import {
  countErrors,
  countTests,
  foundNoTests,
  plainText,
  usefulOutput,
} from "./read-output";
import { MAX_CHECK_OUTPUT_CHARS } from "./result";

// Real output, shortened.
test.each([
  [
    "bun",
    " 1 pass\n 1 skip\n 1 fail\n 1 expect() calls\nRan 3 tests across 1 file. [3.00ms]",
    { passed: 1, failed: 1, skipped: 1 },
  ],
  [
    "bun in two packages",
    " 2 pass\n 0 fail\nRan 2 tests across 1 file. [3.00ms]\n$ bun test\n 3 pass\n 1 fail\n 1 error\nRan 5 tests across 2 files. [3.00ms]",
    { passed: 5, failed: 2, skipped: 0 },
  ],
  [
    "jest",
    "Test Suites: 1 failed, 1 total\nTests:       1 failed, 2 skipped, 14 passed, 17 total\nSnapshots:   0 total",
    { passed: 14, failed: 1, skipped: 2 },
  ],
  [
    "vitest",
    " Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 14 passed | 2 skipped (17)\n   Duration  312ms",
    { passed: 14, failed: 1, skipped: 2 },
  ],
  [
    "pytest",
    "=========== 1 failed, 12 passed, 2 skipped in 0.12s ===========",
    { passed: 12, failed: 1, skipped: 2 },
  ],
  ["pytest -q", "12 passed in 0.12s", { passed: 12, failed: 0, skipped: 0 }],
  [
    "cargo",
    "test result: ok. 3 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out\ntest result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured",
    { passed: 4, failed: 1, skipped: 1 },
  ],
  [
    "mocha",
    "\n  12 passing (20ms)\n  2 failing\n\n  1) adds",
    { passed: 12, failed: 2, skipped: 0 },
  ],
  [
    "node",
    "ℹ tests 4\nℹ suites 0\nℹ pass 3\nℹ fail 1\nℹ cancelled 0\nℹ skipped 0",
    { passed: 3, failed: 1, skipped: 0 },
  ],
  ["go, which has no summary", "ok  \tx/a\t0.320s", null],
])("counts the tests of %s", (_, output, expected) => {
  expect(countTests(output)).toEqual(expected);
});

test.each([
  ["bun", 'error: 0 test files matching **{.test} in --cwd="/x"', true],
  ["jest", "No tests found, exiting with code 1", true],
  ["vitest", "No test files found, exiting with code 1", true],
  ["pytest", "======= no tests ran in 0.01s =======", true],
  ["go", "?   \tx/a\t[no test files]\n?   \tx/b\t[no test files]", true],
  ["go with one", "ok  \tx/a\t0.3s\n?   \tx/b\t[no test files]", false],
  ["anything else", "Segmentation fault", false],
])("knows when %s found no tests", (_, output, expected) => {
  expect(foundNoTests(output)).toBe(expected);
});

test.each([
  ["tsc", "a.ts(1,2): error TS2322: No.\nb.ts(3,4): error TS1005: No.", 2],
  ["eslint", "✖ 12 problems (3 errors, 9 warnings)", 3],
  ["biome", "Checked 3 files in 22ms.\nFound 6 errors.", 6],
  ["mypy", "Found 1 error in 1 file (checked 3 source files)", 1],
  ["rustc", "error: could not compile `x` (lib) due to 2 previous errors", 2],
  ["rustc, one", "error: could not compile `x` (lib) due to previous error", 1],
  ["anything else", "Something went wrong", null],
])("counts the errors of %s", (_, output, expected) => {
  expect(countErrors(output)).toBe(expected);
});

test("output is plain text, one line for each step of a progress bar", () => {
  expect(plainText("\u001b[31mred\u001b[0m\u0000 10%\r20%\r\ndone\tnow")).toBe(
    "red 10%\n20%\ndone\tnow",
  );
});

test("the model gets the failures, not the passes, and not too much", () => {
  const output = [
    "src/a.ts(1,1): error TS1: first",
    ...Array.from({ length: 5_000 }, (_, index) => `(pass) test ${index}`),
    ...Array.from({ length: 1_000 }, (_, index) => `noise ${index} `.repeat(3)),
    "(fail) the last one",
  ].join("\n");

  const useful = usefulOutput(output);

  expect(useful).not.toContain("(pass)");
  expect(useful).toStartWith("src/a.ts(1,1): error TS1: first");
  expect(useful).toEndWith("(fail) the last one");
  expect(useful).toContain("characters left out");
  expect(useful.length).toBeLessThanOrEqual(MAX_CHECK_OUTPUT_CHARS);
});
