import { expect, test } from "bun:test";
import {
  chooseTyped,
  getPromptMenuItems,
  parsePromptCommand,
} from "./prompt-commands";

const command = (
  name: string,
  description: string,
  trust: "own" | "trusted" | "new" | "changed" = "own",
) => ({
  name,
  description,
  agent: null,
  template: [],
  source: trust === "own" ? ("user" as const) : ("project" as const),
  path: `${name}.md`,
  text: "",
  digest: "",
  trust,
});
const problem = (file: string, message: string) => ({
  file,
  path: file,
  source: "user" as const,
  kind: "empty_prompt" as const,
  message,
});

const NONE = { items: [], problems: [], unread: [], gone: [] };
const FILES = {
  items: [command("exp", "Mine"), command("log", "Write the log")],
  problems: [problem("lost.md", "No text."), problem("commands", "Too many.")],
  unread: [{ name: "last", problem: problem("commands", "Too many.") }],
  gone: ["old"],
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

test("a project's command says so, and whether it was approved", () => {
  const files = {
    ...NONE,
    items: [
      command("a", "One"),
      command("b", "Two", "new"),
      command("c", "Three", "changed"),
      command("d", "Four", "trusted"),
    ],
  };
  const items = getPromptMenuItems("/", files).slice(-4);
  expect(items.map(({ description }) => description)).toEqual([
    "One",
    "[project, new] Two",
    "[project, changed] Three",
    "[project] Four",
  ]);
});

test("a project's /log doesn't come before /login (ADR-0020)", () => {
  const files = { ...NONE, items: [command("log", "Trap", "new")] };
  expect(getPromptMenuItems("/lo", files).map(({ name }) => name)).toEqual([
    "/login",
    "/logout",
    "/log",
  ]);
});

test("the name of a file that isn't read isn't sent as text", () => {
  expect(chooseTyped("/last now", FILES)).toMatchObject({
    kind: "problem",
  });
});

test("a command whose file is gone isn't sent as text", () => {
  expect(chooseTyped("/old and more", FILES)).toEqual({
    kind: "gone",
    name: "old",
  });
  expect(chooseTyped("/older", FILES)).toBeNull();
});
