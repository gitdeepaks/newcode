import { expect, test } from "bun:test";
import { slugify } from "./slugify";

test("joins words with single dashes", () => {
  expect(slugify("Hello World")).toBe("hello-world");
});

test("trims punctuation and spaces at both ends", () => {
  expect(slugify("  Hello, World!  ")).toBe("hello-world");
});

test("folds accented letters to ASCII", () => {
  expect(slugify("Crème Brûlée")).toBe("creme-brulee");
});
