import { expect, test } from "bun:test";
import {
  getPromptCommandSuggestions,
  parsePromptCommand,
} from "./prompt-commands";

test("parses /init", () => {
  expect(parsePromptCommand("  /init ")).toEqual({
    name: "/init",
    args: [],
    input: "  /init ",
  });
});

test("suggests /init for /in", () => {
  expect(getPromptCommandSuggestions("/in").map((c) => c.name)).toEqual([
    "/init",
  ]);
});

test("the toast commands for testing aren't offered (C11)", () => {
  for (const name of ["/info", "/success", "/warning", "/error"]) {
    expect(parsePromptCommand(name)).toBeNull();
  }
});

test("suggests /compact for /co", () => {
  expect(getPromptCommandSuggestions("/co").map((c) => c.name)).toEqual([
    "/compact",
  ]);
});

test("parses /budget with its argument", () => {
  expect(parsePromptCommand("/budget 50")).toEqual({
    name: "/budget",
    args: ["50"],
    input: "/budget 50",
  });
});
