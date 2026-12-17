import { expect, test } from "bun:test";
import { createFileReads } from "./file-reads";

test("a file the model never saw is unread", () => {
  const reads = createFileReads();

  expect(reads.check("/w/a.ts", "x")).toEqual({ ok: false, error: "unread" });
});

test("a file as the model saw it can be edited", () => {
  const reads = createFileReads();
  reads.saw("/w/a.ts", "x");

  expect(reads.check("/w/a.ts", "x")).toEqual({ ok: true, value: undefined });
});

test("a file changed since the model saw it is stale", () => {
  const reads = createFileReads();
  reads.saw("/w/a.ts", "x");

  expect(reads.check("/w/a.ts", "y")).toEqual({ ok: false, error: "changed" });
});

test("what the model wrote itself counts as seen", () => {
  const reads = createFileReads();
  reads.saw("/w/a.ts", "x");
  reads.saw("/w/a.ts", "x2");

  expect(reads.check("/w/a.ts", "x2").ok).toBe(true);
});

test("a deleted file is forgotten", () => {
  const reads = createFileReads();
  reads.saw("/w/a.ts", "x");
  reads.forget("/w/a.ts");

  expect(reads.check("/w/a.ts", "x")).toEqual({ ok: false, error: "unread" });
});
