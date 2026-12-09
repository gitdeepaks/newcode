import { describe, expect, test } from "bun:test";
import { DEFAULT_MODE, getNextMode } from "./index";

describe("getNextMode", () => {
  test("build cycles to plan", () => {
    expect(getNextMode("build")).toBe("plan");
  });

  test("plan wraps around to build", () => {
    expect(getNextMode("plan")).toBe("build");
  });

  test("build is the default mode", () => {
    expect(DEFAULT_MODE).toBe("build");
  });
});
