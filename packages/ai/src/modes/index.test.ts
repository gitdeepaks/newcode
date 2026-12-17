import { describe, expect, test } from "bun:test";
import { getCodingModel } from "../models";
import { DEFAULT_MODE, getNextMode, toolsFor } from "./index";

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

describe("toolsFor", () => {
  test("gives apply_patch only to models trained on it", () => {
    const claude = getCodingModel("claude-sonnet-5-5");
    const gpt = getCodingModel("gpt-6.1-terra");

    expect(toolsFor("build", claude)).not.toContain("apply_patch");
    expect(toolsFor("build", claude)).toContain("multi_edit");
    expect(toolsFor("build", gpt)).toContain("apply_patch");
    expect(toolsFor("plan", gpt)).not.toContain("apply_patch");
    expect(toolsFor("build")).not.toContain("apply_patch");
  });
});
