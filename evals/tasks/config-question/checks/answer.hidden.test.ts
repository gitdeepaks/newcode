import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const answer = readFileSync(join(import.meta.dir, "ANSWER.txt"), "utf8");

test("names the default port", () => {
  expect(answer).toContain("4317");
});

test("names the environment variable", () => {
  expect(answer).toContain("APP_LISTEN_PORT");
});
