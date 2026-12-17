import { expect, test } from "bun:test";
import { applyEdits, type Edit, type EditError } from "./edit-engine";

/**
 * Edits that an exact `edit_file` refused, in the shapes models get wrong:
 * whitespace, line endings, indentation, punctuation and misremembered lines.
 * The sessions' own inputs weren't kept (`docs/results.md` only shows
 * `edit_file ✗`), so each case is written after one of those shapes, and its
 * expected file by hand.
 *
 * Day 8's acceptance: at least 90% pass.
 */
type Case = {
  name: string;
  file: string;
  edits: Edit[];
  /** The file after, or the error the model should get. */
  expected: string | EditError["kind"];
};

const CASES: Case[] = [
  {
    name: "file line has trailing spaces the model dropped",
    file: "const a = 1;   \nconst b = 2;\n",
    edits: [
      {
        oldString: "const a = 1;\nconst b = 2;",
        newString: "const a = 1;\nconst b = 3;",
      },
    ],
    expected: "const a = 1;   \nconst b = 3;\n",
  },
  {
    name: "model added trailing spaces the file doesn't have",
    file: "x = 1\ny = 2\n",
    edits: [{ oldString: "x = 1 \ny = 2", newString: "x = 1\ny = 5" }],
    expected: "x = 1\ny = 5\n",
  },
  {
    name: "CRLF file, LF edit over several lines",
    file: "line one\r\nline two\r\nline three\r\n",
    edits: [{ oldString: "line one\nline two", newString: "line one\nline 2" }],
    expected: "line one\r\nline 2\r\nline three\r\n",
  },
  {
    name: "CRLF file, new lines added",
    file: "[a]\r\nk=1\r\n",
    edits: [{ oldString: "[a]\nk=1\n", newString: "[a]\nk=1\nj=2\n" }],
    expected: "[a]\r\nk=1\r\nj=2\r\n",
  },
  {
    name: "tab-indented file, model used two spaces",
    file: "if (a) {\n\tb();\n\tc();\n}\n",
    edits: [
      {
        oldString: "if (a) {\n  b();\n  c();\n}",
        newString: "if (a) {\n  b();\n  d();\n}",
      },
    ],
    expected: "if (a) {\n\tb();\n\td();\n}\n",
  },
  {
    name: "tab-indented file, model used four spaces and nested a block",
    file: "func() {\n\tfor x {\n\t\tuse(x)\n\t}\n}\n",
    edits: [
      {
        oldString: "    for x {\n        use(x)\n    }",
        newString:
          "    for x {\n        if ok(x) {\n            use(x)\n        }\n    }",
      },
    ],
    expected:
      "func() {\n\tfor x {\n\t\tif ok(x) {\n\t\t\tuse(x)\n\t\t}\n\t}\n}\n",
  },
  {
    name: "four-space file, model used two",
    file: "def f():\n    if x:\n        return 1\n    return 0\n",
    edits: [
      {
        oldString: "def f():\n  if x:\n    return 1\n  return 0",
        newString:
          "def f():\n  if x:\n    return 1\n  if y:\n    return 2\n  return 0",
      },
    ],
    expected:
      "def f():\n    if x:\n        return 1\n    if y:\n        return 2\n    return 0\n",
  },
  {
    name: "model left out the method's indentation",
    file: "class Cart {\n  add(item) {\n    this.items.push(item);\n  }\n}\n",
    edits: [
      {
        oldString: "add(item) {\n  this.items.push(item);\n}",
        newString: "add(item) {\n  this.items.push(item);\n  this.save();\n}",
      },
    ],
    expected:
      "class Cart {\n  add(item) {\n    this.items.push(item);\n    this.save();\n  }\n}\n",
  },
  {
    name: "model indented the block one level too deep",
    file: "a:\n  b: 1\n  c: 2\n",
    edits: [
      {
        oldString: "    b: 1\n    c: 2",
        newString: "    b: 1\n    c: 3\n    d: 4",
      },
    ],
    expected: "a:\n  b: 1\n  c: 3\n  d: 4\n",
  },
  {
    name: "file aligns with extra spaces inside a line",
    file: "const short     = 1;\nconst longerName = 2;\n",
    edits: [{ oldString: "const short = 1;", newString: "const short = 10;" }],
    expected: "const short = 10;\nconst longerName = 2;\n",
  },
  {
    name: "model put extra spaces inside a line",
    file: "return a+b;\n",
    edits: [{ oldString: "return  a+b;", newString: "return a + b;" }],
    expected: "return a + b;\n",
  },
  {
    name: "curly quotes in the file, straight from the model",
    file: "msg = “Saved”;\nnext();\n",
    edits: [
      {
        oldString: 'msg = "Saved";\nnext();',
        newString: 'msg = "Saved";\ndone();',
      },
    ],
    expected: "msg = “Saved”;\ndone();\n",
  },
  {
    name: "em dash in a comment",
    file: "// Load — then cache\nload();\n",
    edits: [
      {
        oldString: "// Load - then cache\nload();",
        newString: "// Load - then cache\nload(true);",
      },
    ],
    expected: "// Load — then cache\nload(true);\n",
  },
  {
    name: "non-breaking space in the file",
    file: "price:\u00a010 EUR\nqty: 1\n",
    edits: [
      {
        oldString: "price: 10 EUR\nqty: 1",
        newString: "price: 10 EUR\nqty: 2",
      },
    ],
    expected: "price:\u00a010 EUR\nqty: 2\n",
  },
  {
    name: "ellipsis character",
    file: "log('Loading…');\nstart();\n",
    edits: [
      {
        oldString: "log('Loading...');\nstart();",
        newString: "log('Loading...');\nstart(1);",
      },
    ],
    expected: "log('Loading…');\nstart(1);\n",
  },
  {
    name: "a misremembered line between the right first and last lines",
    file: "if (user) {\n  greet(user.name);\n  track('login');\n}\n",
    edits: [
      {
        oldString: "if (user) {\n  greet(user.fullName);\n  track('login');\n}",
        newString:
          "if (user) {\n  greet(user.fullName);\n  track('login', user.id);\n}",
      },
    ],
    expected:
      "if (user) {\n  greet(user.name);\n  track('login', user.id);\n}\n",
  },
  {
    name: "oldString ends with a line break, file line has trailing spaces",
    file: "keep();\nremove();  \nkeep2();\n",
    edits: [{ oldString: "remove();\n", newString: "" }],
    expected: "keep();\nkeep2();\n",
  },
  {
    name: "deleting lines of a CRLF file",
    file: "a\r\nb\r\nc\r\n",
    edits: [{ oldString: "b\n", newString: "" }],
    expected: "a\r\nc\r\n",
  },
  {
    name: "inserting a line after one, in a tab file with trailing tab",
    file: "\tfirst();\t\n\tthird();\n",
    edits: [
      { oldString: "    first();", newString: "    first();\n    second();" },
    ],
    expected: "\tfirst();\t\n\tsecond();\n\tthird();\n",
  },
  {
    name: "JSDoc in a tab file, model used spaces",
    file: "\t/**\n\t * Adds.\n\t */\n\tadd() {}\n",
    edits: [
      {
        oldString: "    /**\n     * Adds.\n     */",
        newString:
          "    /**\n     * Adds two numbers.\n     * @returns the sum\n     */",
      },
    ],
    expected:
      "\t/**\n\t * Adds two numbers.\n\t * @returns the sum\n\t */\n\tadd() {}\n",
  },
  {
    name: "YAML list, model dropped the indentation",
    file: "steps:\n  - run: a\n  - run: b\n",
    edits: [
      {
        oldString: "- run: a\n- run: b",
        newString: "- run: a\n- run: b\n- run: c",
      },
    ],
    expected: "steps:\n  - run: a\n  - run: b\n  - run: c\n",
  },
  {
    name: "duplicate blocks, exactly",
    file: "reset();\nstep();\nreset();\n",
    edits: [{ oldString: "reset();", newString: "init();" }],
    expected: "ambiguous",
  },
  {
    name: "duplicate blocks, loosely",
    file: "\tclose();\nwork();\n\tclose();\n",
    edits: [{ oldString: "  close();\n", newString: "  end();\n" }],
    expected: "ambiguous",
  },
  {
    name: "accented identifiers in a CRLF file",
    file: "const café = 1;\r\nconst thé = 2;\r\n",
    edits: [
      {
        oldString: "const café = 1;\nconst thé = 2;",
        newString: "const café = 1;\nconst thé = 3;",
      },
    ],
    expected: "const café = 1;\r\nconst thé = 3;\r\n",
  },
  {
    name: "emoji in a string, trailing whitespace",
    file: 'say("🎉 done") \nexit()\n',
    edits: [
      {
        oldString: 'say("🎉 done")\nexit()',
        newString: 'say("🎉 done")\nexit(0)',
      },
    ],
    expected: 'say("🎉 done") \nexit(0)\n',
  },
  {
    name: "CRLF, tabs and trailing whitespace together",
    file: "\tconst t = 30;  \r\n\tconst r = 1;\r\n",
    edits: [
      {
        oldString: "    const t = 30;\n    const r = 1;",
        newString: "    const t = 45;\n    const r = 1;\n    const n = 3;",
      },
    ],
    // The changed line keeps the trailing spaces the model didn't see.
    expected: "\tconst t = 45;  \r\n\tconst r = 1;\r\n\tconst n = 3;\r\n",
  },
  {
    name: "model sent CRLF into an LF file",
    file: "one\ntwo\n",
    edits: [{ oldString: "one\r\ntwo", newString: "one\r\n2" }],
    expected: "one\n2\n",
  },
  {
    name: "whitespace-only line in the file, empty in the model's",
    file: "a();\n    \nb();\n",
    edits: [{ oldString: "a();\n\nb();", newString: "a();\n\nc();" }],
    expected: "a();\n    \nc();\n",
  },
  {
    name: "replaceAll over loose matches",
    file: "old(); \nkeep();\nold();\t\n",
    edits: [
      { oldString: "old();\n", newString: "fresh();\n", replaceAll: true },
    ],
    expected: "fresh(); \nkeep();\nfresh();\t\n",
  },
  {
    name: "text that isn't in the file at all",
    file: "alpha();\n",
    edits: [{ oldString: "omega();", newString: "beta();" }],
    expected: "not_found",
  },
];

test("there are 30 cases", () => {
  expect(CASES).toHaveLength(30);
});

const outcomes = CASES.map(({ file, edits, expected }) => {
  const result = applyEdits(file, edits);
  return result.ok
    ? result.value.content === expected
    : result.error.kind === expected;
});

for (const { name, file, edits, expected } of CASES) {
  test(name, () => {
    const result = applyEdits(file, edits);
    expect(result.ok ? result.value.content : result.error.kind).toBe(expected);
  });
}

test("at least 90% of the cases pass", () => {
  const passed = outcomes.filter(Boolean).length;
  expect(passed / CASES.length).toBeGreaterThanOrEqual(0.9);
});
