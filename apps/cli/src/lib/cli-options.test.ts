import { expect, test } from "bun:test";
import { parseCliOptions } from "./cli-options";

test("asks unless told not to", () => {
  expect(parseCliOptions([])).toMatchObject({ yolo: false, problem: null });
  expect(parseCliOptions(["--yolo"])).toMatchObject({
    yolo: true,
    problem: null,
  });
});

test("a typo is reported, not ignored", () => {
  const { yolo, problem } = parseCliOptions(["--yollo"]);
  expect(yolo).toBe(false);
  expect(problem).toContain("--yollo");
});
