import { expect, test } from "bun:test";
import { mentionedNames } from "./mentions";

test.each([
  ["Ask @reviewer to look", ["reviewer"]],
  ["@reviewer, then @db-expert. And @reviewer", ["reviewer", "db-expert"]],
  ["I don't know: (@reviewer)?", ["reviewer"]],
  ["Read @src/a.ts and @reviewer.md, @docs/", []],
  ["Mail me@reviewer or @Reviewer or @reviewer_2", []],
])("%p names %p", (text, names) => {
  expect(mentionedNames(text)).toEqual(names);
});
