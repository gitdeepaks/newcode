import { describe, expect, test } from "bun:test";
import { getCodingModel } from "../models";
import { toolsFor } from "../modes";
import {
  subagentModelId,
  subagentNames,
  subagentsIn,
  subagentTools,
} from "./registry";

const CLAUDE = getCodingModel("claude-sonnet-5-5");
const GPT = getCodingModel("gpt-6.2-sol");

describe("subagentTools", () => {
  test("explore only reads", () => {
    expect(subagentTools("explore", GPT)).toEqual([
      "read_file",
      "list_directory",
      "glob",
      "grep",
      "git_status",
      "git_diff",
    ]);
  });

  test("general has build mode's, but no way to delegate, ask or publish", () => {
    const tools = subagentTools("general", CLAUDE);

    expect(tools).toEqual([
      "read_file",
      "write_file",
      "delete_file",
      "edit_file",
      "multi_edit",
      "list_directory",
      "glob",
      "grep",
      "git_status",
      "git_diff",
      "diagnostics",
      "bash_output",
      "bash",
    ]);
    expect(subagentTools("general", GPT)).toContain("apply_patch");
  });

  test("none can start another", () => {
    for (const agent of subagentNames) {
      expect(subagentTools(agent, GPT)).not.toContain("task");
    }
  });
});

test("explore runs on the cheap model of the parent's provider, general on the parent's", () => {
  expect(subagentModelId("explore", "claude-opus-5-5")).toBe(
    "claude-haiku-5-5",
  );
  expect(subagentModelId("explore", "gpt-6.3-astra")).toBe("gpt-6-luna");
  expect(subagentModelId("general", "claude-opus-5-5")).toBe("claude-opus-5-5");
});

test("plan mode has explore only", () => {
  expect(subagentsIn("plan")).toEqual(["explore"]);
  expect(subagentsIn("build")).toEqual(["explore", "general"]);
});

test("a model gets task only from a CLI that can run it", () => {
  for (const mode of ["build", "plan"] as const) {
    expect(toolsFor(mode, GPT)).not.toContain("task");
    expect(toolsFor(mode, GPT, { runsSubagents: true })).toContain("task");
  }
});
