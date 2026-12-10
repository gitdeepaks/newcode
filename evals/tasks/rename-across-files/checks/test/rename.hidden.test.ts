import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { computeOrderTotal } from "../src/cart";
import * as api from "../src/index";

// Built from parts so this file does not count as a leftover mention.
const OLD_NAME = ["calc", "Total"].join("");
const ROOT = join(import.meta.dir, "..");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".git" || entry.name === "node_modules") {
      return [];
    }
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

test("computeOrderTotal keeps the old behaviour", () => {
  expect(
    computeOrderTotal([
      { sku: "a", unitPrice: 250, quantity: 2 },
      { sku: "b", unitPrice: 100, quantity: 1 },
    ]),
  ).toBe(600);
});

test("the index exports the new name", () => {
  expect(typeof api.computeOrderTotal).toBe("function");
});

test("no file mentions the old name", () => {
  const offenders = filesUnder(ROOT).filter((path) =>
    readFileSync(path, "utf8").includes(OLD_NAME),
  );
  expect(offenders).toEqual([]);
});
