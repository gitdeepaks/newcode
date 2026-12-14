import { expect, test } from "bun:test";
import { oneLine } from "./one-line";

test("nothing in a command is hidden from the user", () => {
  // A terminal shows nothing between these two, and stripping them would not
  // either.
  const hidden = "rm -rf 'x\u001b]' ~/Documents '\u0007'";
  expect(oneLine(hidden)).toBe("rm -rf 'x\\u{1b}]' ~/Documents '\\u{7}'");
  // Shows what follows from right to left.
  expect(oneLine("rm \u202ex")).toBe("rm \\u{202e}x");
});

test("puts lines together and says how much it left out", () => {
  expect(oneLine(" a \\\n  b ")).toBe("a \\ b");
  expect(oneLine("abcdef", 4)).toBe("abcd… (2 more characters)");
});
