import { expect, test } from "bun:test";
import { backgroundsOf } from "./colours";

test("the colour behind each cell, in both ways to write it", () => {
  const screen = [
    "a\x1b[48;2;1;4;9mb\x1b[38;2;200;200;200mc\x1b[49md",
    "\x1b[48;5;235;1m日\x1b[0me",
    "\x1b[38;5;48;48;5;196mf\x1b[48;5;7mg",
  ].join("\n");

  expect(backgroundsOf(screen)).toEqual([
    [null, [1, 4, 9], [1, 4, 9], null],
    [[38, 38, 38], [38, 38, 38], null],
    [[255, 0, 0], null],
  ]);
});
