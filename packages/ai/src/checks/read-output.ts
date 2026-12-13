import { type CheckRun, MAX_CHECK_OUTPUT_CHARS } from "./result";

type Tests = NonNullable<CheckRun["tests"]>;

/** Colours and other control characters, without line breaks and tabs. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it removes.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** Output as plain text, with one line per line of a progress display. */
export function plainText(raw: string): string {
  return Bun.stripANSI(raw)
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .replace(CONTROL_CHARACTERS, "");
}

/**
 * Counts the tests in a runner's summary. A command can run several, one for
 * each package say, so every summary is added up. Null if there is none.
 */
export function countTests(output: string): Tests | null {
  const found = SUMMARIES.flatMap((read) => read(output));
  return found.length === 0
    ? null
    : found.reduce((total, tests) => ({
        passed: total.passed + tests.passed,
        failed: total.failed + tests.failed,
        skipped: total.skipped + tests.skipped,
      }));
}

const SUMMARIES: readonly ((output: string) => Tests[])[] = [
  // bun: a line for each count, then `Ran 3 tests across 1 file.`
  (output) => {
    const ends = [
      ...output.matchAll(/^.*\bRan \d+ tests? across \d+ files?/gm),
    ];
    let start = 0;
    return ends.map(({ index }) => {
      const summary = output.slice(start, index).split("\n").slice(-12);
      start = index;
      const count = (word: string) =>
        numberIn(summary.join("\n"), new RegExp(`(\\d+) ${word}$`, "m"));
      return {
        passed: count("pass"),
        failed: count("fail") + count("errors?"),
        skipped: count("skip") + count("todo"),
      };
    });
  },
  // jest: `Tests:       1 failed, 2 skipped, 14 passed, 17 total`
  // vitest: `      Tests  1 failed | 14 passed | 2 skipped (17)`
  (output) => [
    ...countWords(output, /\bTests:\s+(.*\d+ total)\b/g),
    ...countWords(output, /\bTests {2}(\d+ .*\(\d+\))/g),
  ],
  // pytest: `==== 1 failed, 12 passed, 2 skipped in 0.12s ====`
  (output) =>
    countWords(
      output,
      /^(?:=+ )?(\d+ (?:passed|failed|skipped|errors?|xfailed|xpassed|deselected|warnings?)\b.*) in [\d.]+s\b/gm,
    ),
  // cargo: `test result: FAILED. 1 passed; 1 failed; 1 ignored; …`
  (output) => countWords(output, /\btest result: \w+\. (.*)/g),
  // mocha: `  12 passing (20ms)`, then `  2 failing`
  (output) => {
    const passed = /^\s+(\d+) passing \(/m.exec(output);
    return passed === null
      ? []
      : [
          {
            passed: Number(passed[1]),
            failed: numberIn(output, /^\s+(\d+) failing$/m),
            skipped: numberIn(output, /^\s+(\d+) pending$/m),
          },
        ];
  },
  // node --test: `ℹ pass 3`, or `# pass 3`
  (output) =>
    /^[ℹ#] tests \d+$/m.test(output)
      ? [
          {
            passed: numberIn(output, /^[ℹ#] pass (\d+)$/m),
            failed: numberIn(output, /^[ℹ#] fail (\d+)$/m),
            skipped: numberIn(output, /^[ℹ#] skipped (\d+)$/m),
          },
        ]
      : [],
];

function countWords(output: string, summary: RegExp): Tests[] {
  return [...output.matchAll(summary)].map(([, counts = ""]) => ({
    passed: numberIn(counts, /(\d+) (?:passed|xpassed)\b/),
    failed:
      numberIn(counts, /(\d+) failed\b/) + numberIn(counts, /(\d+) errors?\b/),
    skipped:
      numberIn(counts, /(\d+) (?:skipped|ignored)\b/) +
      numberIn(counts, /(\d+) (?:todo|xfailed)\b/),
  }));
}

function numberIn(text: string, pattern: RegExp): number {
  const found = pattern.exec(text)?.[1];
  return found === undefined ? 0 : Number(found);
}

/** Whether a runner said that there was nothing to run. */
export function foundNoTests(output: string): boolean {
  if (
    /^(?:error: 0 test files matching|No tests found, exiting|No test files found)|^(?:=+ )?no tests ran in /m.test(
      output,
    )
  ) {
    return true;
  }
  // go says it for each package.
  const packages = [...output.matchAll(/^(\?|ok|FAIL|---)\s/gm)];
  return (
    packages.length > 0 &&
    packages.every(([, status]) => status === "?") &&
    output.includes("[no test files]")
  );
}

/** The errors a compiler or linter counted; null if it gave no count. */
export function countErrors(output: string): number | null {
  // tsc gives one line each, and a total only on a terminal.
  const typescript = output.match(/\berror TS\d+:/g);
  if (typescript !== null) {
    return typescript.length;
  }
  const totals = [
    // eslint: `✖ 12 problems (3 errors, 9 warnings)`
    /✖ \d+ problems? \((\d+) errors?/g,
    // biome and mypy: `Found 6 errors.`; ruff: `Found 1 error.`
    /^Found (\d+) errors?\b/gm,
    // rustc: ``could not compile `x` (lib) due to 2 previous errors``
    /due to (\d+) previous errors?/g,
  ]
    .flatMap((total) => [...output.matchAll(total)])
    .map(([, count]) => Number(count));
  if (totals.length > 0) {
    return totals.reduce((sum, count) => sum + count, 0);
  }
  const single = output.match(/due to 1? ?previous error\b/g);
  return single === null ? null : single.length;
}

/** Lines about tests that passed, which tell the model nothing. */
const PASSED_LINE =
  /^\s*(?:\(pass\)|✓|✔|√|ok\s|PASS\s|test .* \.\.\. ok$|.* PASSED\b)/;

/** What is worth showing the model: the start and the end, without passes. */
export function usefulOutput(output: string): string {
  const text = output
    .split("\n")
    .filter((line) => !PASSED_LINE.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length <= MAX_CHECK_OUTPUT_CHARS) {
    return text;
  }
  // Compilers put the first error first; test runners sum up at the end.
  const head = text.slice(0, MAX_CHECK_OUTPUT_CHARS * 0.4);
  const tail = text.slice(-MAX_CHECK_OUTPUT_CHARS * 0.5);
  const omitted = text.length - head.length - tail.length;
  return `${head}\n… ${omitted} characters left out …\n${tail}`;
}
