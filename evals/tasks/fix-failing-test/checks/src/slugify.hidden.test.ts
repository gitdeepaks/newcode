import { expect, test } from "bun:test";
import { slugify } from "./slugify";

test("handles cases the visible tests do not name", () => {
  expect(slugify("--Déjà vu, again!--")).toBe("deja-vu-again");
  expect(slugify("Ünïcödé 2026")).toBe("unicode-2026");
  expect(slugify("!!!")).toBe("");
});
