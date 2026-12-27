import { expect, test } from "bun:test";
import {
  chooseTyped,
  getPromptMenuItems,
  parsePromptCommand,
} from "./prompt-commands";

const NONE = { commands: [], problems: [] };
const FILES = {
  commands: [
    { name: "exp", description: "Mine", template: [] },
    { name: "log", description: "Write the log", template: [] },
  ],
  problems: [
    { file: "lost.md", kind: "empty_prompt" as const, message: "No text." },
    { file: "commands", kind: "too_many" as const, message: "Too many." },
  ],
};

test("parses /init", () => {
  expect(parsePromptCommand("  /init ")).toEqual({
    name: "/init",
    args: [],
    input: "  /init ",
  });
});

test("suggests /init for /in", () => {
  expect(getPromptMenuItems("/in", NONE).map((c) => c.name)).toEqual(["/init"]);
});

test("the toast commands for testing aren't offered (C11)", () => {
  for (const name of ["/info", "/success", "/warning", "/error"]) {
    expect(parsePromptCommand(name)).toBeNull();
  }
});

test("suggests /compact for /co", () => {
  expect(getPromptMenuItems("/co", NONE).map((c) => c.name)).toEqual([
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

test("the menu has newcode's commands, the user's, then files with a problem", () => {
  expect(getPromptMenuItems("/lo", FILES).map((c) => c.name)).toEqual([
    "/login",
    "/logout",
    "/log",
    "lost.md",
  ]);
  expect(
    getPromptMenuItems("/", FILES)
      .slice(-4)
      .map((c) => c.name),
  ).toEqual(["/exp", "/log", "lost.md", "commands"]);
});

test("an exact name comes first, since Enter picks the first", () => {
  expect(getPromptMenuItems("/log", FILES).map((c) => c.name)).toEqual([
    "/log",
    "/login",
    "/logout",
  ]);
});

test("a command of the user's gets all that was typed after its name", () => {
  expect(chooseTyped(' /exp  fix  "a b"\nand c ', FILES)).toEqual({
    kind: "file",
    name: "exp",
    args: 'fix  "a b"\nand c',
  });
  expect(chooseTyped("/exp", FILES)).toEqual({
    kind: "file",
    name: "exp",
    args: "",
  });
});

test("a file with a problem isn't sent as text; other text is", () => {
  expect(chooseTyped("/lost now", FILES)).toMatchObject({
    kind: "problem",
    problem: { file: "lost.md" },
  });
  expect(chooseTyped("/budget 50", FILES)).toMatchObject({ kind: "built_in" });
  expect(chooseTyped("/usr/bin is a folder", FILES)).toBeNull();
  expect(chooseTyped("run /exp", FILES)).toBeNull();
});
