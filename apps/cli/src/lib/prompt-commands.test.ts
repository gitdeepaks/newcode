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
    "/info",
  ]);
});

test("suggests /compact for /co", () => {
  expect(getPromptCommandSuggestions("/co").map((c) => c.name)).toEqual([
    "/compact",
  ]);
});
