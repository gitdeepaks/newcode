import { expect, test } from "bun:test";
import { withStorableText } from "./plain-json";

const half = "😀".slice(0, 1);

test("what Postgres can't store becomes a replacement character", () => {
  expect(
    withStorableText({
      text: "a\0b",
      [`key${half}`]: [`${half} start`, `end ${"😀".slice(1)}`, 1, null, true],
    }),
  ).toEqual({
    text: "a\uFFFDb",
    "key\uFFFD": ["\uFFFD start", "end \uFFFD", 1, null, true],
  });
});

test("all other text stays as it is, also what only looks like an escape", () => {
  const text = {
    emoji: "😀 👩‍👩‍👧‍👦 नमस्ते",
    written: String.raw`\u0000 \\u0000 \ud83d "\n`,
    control: "\u001b[31m\t\n\u0001",
  };
  expect(withStorableText(text)).toEqual(text);
});
