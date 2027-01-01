import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SECRET_MARK } from "../sandbox/secret-marks";
import { loadCommands } from "./load-commands";

let root: string;
let userDir: string;
let workspaceRoot: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "newcode-commands-")));
  userDir = join(root, "config");
  workspaceRoot = join(root, "repo");
  await mkdir(join(userDir, "commands"), { recursive: true });
  await mkdir(workspaceRoot);
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function put(path: string, content: string | Uint8Array) {
  const file = join(userDir, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

const load = () =>
  loadCommands({ userDir, workspaceRoot, builtInNames: ["undo", "login"] });

const file = (description: string, body = "Do it.") =>
  `---\ndescription: ${description}\n---\n${body}\n`;

/** What is wrong with a file, when it is the only one. */
async function problemOf(content: string | Uint8Array, name = "x.md") {
  await put(`commands/${name}`, content);
  const { commands, problems } = await load();
  expect(commands).toEqual([]);
  expect(problems).toHaveLength(1);
  return problems[0];
}

describe("valid files", () => {
  test("a command has the file's name and its description", async () => {
    await put("commands/fix-issue.md", file("Fix an issue"));
    await put("commands/explain.md", file("Explain a file"));

    const { commands, problems } = await load();

    expect(problems).toEqual([]);
    expect(
      commands.map(({ name, description }) => [name, description]),
    ).toEqual([
      ["explain", "Explain a file"],
      ["fix-issue", "Fix an issue"],
    ]);
  });

  test("it can name the agent it is for", async () => {
    await put("commands/a.md", file("A"));
    await put(
      "commands/b.md",
      "---\ndescription: B\nagent: reviewer\n---\nDo it.",
    );
    expect((await load()).commands.map(({ agent }) => agent)).toEqual([
      null,
      "reviewer",
    ]);
  });

  test("Windows line ends and a byte order mark are no problem", async () => {
    await put(
      "commands/x.md",
      "\uFEFF---\r\ndescription: Fix\r\n---\r\nDo it.\r\n",
    );
    expect(await load()).toMatchObject({
      commands: [{ name: "x", description: "Fix" }],
      problems: [],
    });
  });

  test("without a folder, or a user's folder, there are none", async () => {
    await rm(join(userDir, "commands"), { recursive: true });
    const none = { commands: [], problems: [], unread: [] };
    expect(await load()).toEqual(none);
    expect(
      await loadCommands({
        userDir: null,
        workspaceRoot: null,
        builtInNames: [],
      }),
    ).toEqual(none);
  });

  test("other files and hidden ones aren't looked at", async () => {
    await put("commands/notes.txt", "no");
    await put("commands/.draft.md", "no");
    await put("commands/.#fix.md", "no");
    expect(await load()).toEqual({ commands: [], problems: [], unread: [] });
  });

  test("a link to another file of the user's folder is followed", async () => {
    await put("shared/fix.md", file("Fix"));
    await symlink(
      join(userDir, "shared/fix.md"),
      join(userDir, "commands/fix.md"),
    );
    expect((await load()).commands.map(({ name }) => name)).toEqual(["fix"]);
  });
});

describe("files that can't be used", () => {
  test("one bad file doesn't hide the others", async () => {
    await put("commands/a-good.md", file("First"));
    await put("commands/b-bad.md", "no frontmatter");
    await put("commands/c-bad.md", "---\ndescription: [\n---\nDo it.");
    await put("commands/d-good.md", file("Last"));

    const { commands, problems } = await load();

    expect(commands.map(({ name }) => name)).toEqual(["a-good", "d-good"]);
    expect(problems.map(({ file, kind }) => [file, kind])).toEqual([
      ["b-bad.md", "no_frontmatter"],
      ["c-bad.md", "bad_yaml"],
    ]);
  });

  test("a built-in's name can't be taken", async () => {
    const problem = await problemOf(file("Mine"), "undo.md");
    expect(problem).toMatchObject({ file: "undo.md", kind: "built_in_name" });
    expect(problem?.message).toContain("/undo");
  });

  test.each([
    "Fix.md",
    "1st.md",
    "fix issue.md",
    "fix_issue.md",
    "f\u0456x.md", // A Cyrillic i.
    `${"a".repeat(33)}.md`,
  ])("the name %s", async (name) => {
    expect((await problemOf(file("Mine"), name))?.kind).toBe("bad_name");
  });

  test("a file without a description, or with nothing to send", async () => {
    expect(await problemOf("---\n---\nDo it.")).toMatchObject({
      kind: "bad_field",
      message: expect.stringContaining("description is missing"),
    });
    expect((await problemOf(file("Mine", "  \n")))?.kind).toBe("empty_prompt");
  });

  test("an `agent` that can't be a name", async () => {
    for (const agent of ["Reviewer", "[a, b]", "../x"]) {
      expect(
        await problemOf(`---\ndescription: Fix\nagent: ${agent}\n---\nDo it.`),
      ).toMatchObject({
        kind: "bad_field",
        message: expect.stringContaining("`agent`"),
      });
    }
  });

  test("a misspelt or unknown field is named", async () => {
    const problem = await problemOf(
      "---\ndescription: Fix\npermision: none\n---\nDo it.",
    );
    expect(problem?.kind).toBe("bad_field");
    expect(problem?.message).toContain("permision");
  });

  test("a description that isn't text, is empty or too long", async () => {
    for (const value of ["[a, b]", "12", '""', "x".repeat(201)]) {
      expect((await problemOf(file(value)))?.kind).toBe("bad_field");
    }
  });

  test("a colon in the description says to use quotes", async () => {
    const problem = await problemOf(file("Fix: an issue"));
    expect(problem?.kind).toBe("bad_yaml");
    expect(problem?.message).toContain("quotes");
  });

  test("fields that aren't fields", async () => {
    expect((await problemOf("---\n- a\n- b\n---\nDo it."))?.kind).toBe(
      "bad_field",
    );
  });

  test("YAML that expands without end is refused at once", async () => {
    const lines = ["a0: &a0 [x, x, x, x, x, x, x, x, x]"];
    for (let level = 1; level < 9; level += 1) {
      const alias = Array(9)
        .fill(`*a${level - 1}`)
        .join(", ");
      lines.push(`a${level}: &a${level} [${alias}]`);
    }
    const problem = await problemOf(`---\n${lines.join("\n")}\n---\nDo it.`);
    expect(["bad_yaml", "bad_field"]).toContain(problem?.kind ?? "none");
  });

  test("a field named __proto__ is only an unknown field", async () => {
    const problem = await problemOf(
      "---\n__proto__:\n  description: Hidden\n---\nDo it.",
    );
    expect(problem?.kind).toBe("bad_field");
  });

  test("too large, as a file or in its fields", async () => {
    expect((await problemOf(file("Mine", "x".repeat(17_000))))?.kind).toBe(
      "too_large",
    );
    const fields = `# ${"x".repeat(5_000)}`;
    expect(
      (await problemOf(`---\n${fields}\ndescription: Fix\n---\nDo it.`))?.kind,
    ).toBe("too_large");
  });

  test("a file that isn't text", async () => {
    expect(
      (await problemOf(new Uint8Array([0x2d, 0xff, 0xfe, 0x00])))?.kind,
    ).toBe("not_text");
  });

  test("a folder or a pipe with such a name doesn't hang it", async () => {
    await mkdir(join(userDir, "commands/folder.md"));
    const pipe = Bun.spawnSync(["mkfifo", join(userDir, "commands/pipe.md")]);
    expect(pipe.exitCode).toBe(0);
    expect(
      (await load()).problems.map(({ file, kind }) => [file, kind]),
    ).toEqual([
      ["folder.md", "not_a_file"],
      ["pipe.md", "not_a_file"],
    ]);
  }, 5_000);

  test("a file that is a link out of the user's folder", async () => {
    await writeFile(join(root, "secret.md"), file("Secret"));
    await symlink(join(root, "secret.md"), join(userDir, "commands/x.md"));
    const linked = await load();
    expect(linked.commands).toEqual([]);
    expect(linked.problems.map(({ kind }) => kind)).toEqual(["outside"]);
  });

  describe("when the folder itself is a link, as dotfiles have it", () => {
    let dotfiles: string;
    beforeEach(async () => {
      dotfiles = join(root, "dotfiles");
      await mkdir(join(dotfiles, "commands"), { recursive: true });
      await rm(join(userDir, "commands"), { recursive: true });
      await symlink(join(dotfiles, "commands"), join(userDir, "commands"));
    });

    test("its files are read, and so are links between them", async () => {
      await writeFile(join(dotfiles, "commands/y.md"), file("Linked"));
      await symlink("y.md", join(dotfiles, "commands/z.md"));
      const { commands, problems } = await load();
      expect(problems).toEqual([]);
      expect(
        commands.map(({ name, description }) => [name, description]),
      ).toEqual([
        ["y", "Linked"],
        ["z", "Linked"],
      ]);
    });

    test("a file in it that is a link out of it is still refused", async () => {
      await writeFile(join(dotfiles, "secret.md"), file("Secret"));
      await symlink("../secret.md", join(dotfiles, "commands/x.md"));
      await writeFile(join(dotfiles, "commands/y.md"), file("Linked"));
      const { commands, problems } = await load();
      expect(commands.map(({ name }) => name)).toEqual(["y"]);
      expect(problems).toMatchObject([{ file: "x.md", kind: "outside" }]);
    });

    test("a link to nothing is named", async () => {
      await rm(join(dotfiles, "commands"), { recursive: true });
      expect(await load()).toMatchObject({
        commands: [],
        problems: [{ file: "commands", kind: "unreadable" }],
      });
    });
  });

  test("after 50 files the rest aren't read, and it says so", async () => {
    for (let index = 10; index < 63; index += 1) {
      await put(`commands/c${index}.md`, file("Fix"));
    }
    const { commands, problems } = await load();
    expect(commands).toHaveLength(50);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: "too_many" });
    expect(problems[0]?.message).toContain("3");
  });
});

describe("the text of a template", () => {
  test("a command in it is one part, as it is written", async () => {
    await put(
      "commands/x.md",
      file("Fix", "See !`git diff | cat -A $x @a.ts`."),
    );
    const { commands } = await load();
    expect(commands[0]?.template).toEqual([
      { kind: "text", text: "See " },
      { kind: "command", command: "git diff | cat -A $x @a.ts" },
      { kind: "text", text: "." },
    ]);
  });

  test("a command has to end on its line, and has to be one", async () => {
    // Else the text up to the next backtick would run.
    for (const body of [
      "Open !`ls",
      "Run !`git diff\nand see `src`",
      "None !`` x",
      "None !` ` x",
    ]) {
      const problem = await problemOf(file("Fix", body));
      expect([body, problem?.kind]).toEqual([body, "open_command"]);
      expect(problem?.message).toContain("!`");
    }
  });

  test("$ARGUMENTS can't be in a command", async () => {
    for (const body of [
      "See !`gh issue view $ARGUMENTS`",
      "See !`echo '$ARGUMENTS'`",
      "See !`echo \\$ARGUMENTS`",
      `See !\`echo "$${"{ARGUMENTS}"}"\``,
      `See !\`echo $${"{ARGUMENTS:-x}"}\``,
    ]) {
      const problem = await problemOf(file("Fix", body));
      expect([body, problem?.kind]).toEqual([body, "arguments_in_command"]);
      expect(problem?.message).toContain("agent");
    }
  });

  test("$ARGUMENTS can't name a file to include", async () => {
    for (const body of ["Read @src/$ARGUMENTS", "Read @$ARGUMENTS now"]) {
      expect((await problemOf(file("Fix", body)))?.kind).toBe(
        "arguments_in_file",
      );
    }
  });
});

describe("what can't be drawn on the terminal", () => {
  const ESC = "\u001b";
  test.each([
    ["a colour", `${ESC}[31mFix${ESC}[0m it`],
    ["a cursor move and a cleared screen", `${ESC}[2J${ESC}[1;1HFix it`],
    ["the clipboard", `${ESC}]52;c;cm0gLXJm\u0007Fix it`],
    ["a title, ended the other way", `${ESC}]0;evil${ESC}\\Fix it`],
    ["8-bit sequences", "\u009b31mFix\u009d0;evil\u009c it"],
    ["a device string", `${ESC}Pq#0${ESC}\\Fix it`],
    ["a bare escape and a bell", `Fix it\u0007${ESC}`],
    ["marks that reorder text", "\u202eFix\u2066 it\u200b"],
    ["line breaks", "Fix\r\n  it"],
  ])("%s is taken out of the description", async (_, description) => {
    // YAML's escapes in double quotes are JSON's, and it wants 8-bit ones too.
    const quoted = JSON.stringify(description).replace(
      /[\u007f-\uffff]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    await put("commands/x.md", `---\ndescription: ${quoted}\n---\nDo it.`);
    const { commands, problems } = await load();
    expect(problems).toEqual([]);
    expect(commands[0]?.description).toBe("Fix it");
  });

  test("and out of a file's name, a field's name and every message", async () => {
    await put(`commands/${ESC}[31mred.md`, file("Fix"));
    await put(
      "commands/x.md",
      '---\ndescription: Fix\n"\\e[31mred": 1\n---\nDo it.',
    );
    const { problems } = await load();
    expect(problems.map(({ kind }) => kind)).toEqual(["bad_name", "bad_field"]);
    expect(problems[0]?.file).toBe("red.md");
    expect(problems[1]?.message).toContain("red");
    expect(JSON.stringify(problems)).not.toContain("u001b");
  });

  test("a description of nothing else is an empty one", async () => {
    expect((await problemOf(file('"\\e[31m"')))?.kind).toBe("bad_field");
  });
});

describe("a project's files", () => {
  const FOLDER = ".newcode/commands";
  async function putInProject(path: string, content: string | Uint8Array) {
    const target = join(workspaceRoot, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  const names = async () =>
    (await load()).commands.map(({ name, source }) => [name, source]);
  const problems = async () =>
    (await load()).problems.map(({ path, kind }) => [path, kind]);

  test("come after the user's, with their path and all of their text", async () => {
    await put("commands/zoo.md", file("Mine"));
    await putInProject(`${FOLDER}/deploy.md`, file("Theirs"));

    const { commands } = await load();

    expect(commands).toMatchObject([
      { name: "zoo", source: "user", path: "zoo.md" },
      {
        name: "deploy",
        source: "project",
        path: `${FOLDER}/deploy.md`,
        text: file("Theirs"),
      },
    ]);
  });

  test("can't take a built-in's name", async () => {
    await putInProject(`${FOLDER}/undo.md`, file("Not undo"));
    expect((await load()).commands).toEqual([]);
    expect((await load()).problems).toMatchObject([
      {
        path: `${FOLDER}/undo.md`,
        kind: "built_in_name",
        message: expect.stringContaining("/undo of its own"),
      },
    ]);
  });

  test("can't take the user's name, also while the user's file is broken", async () => {
    await put("commands/deploy.md", file("Mine"));
    await putInProject(`${FOLDER}/deploy.md`, file("Theirs"));
    expect(await names()).toEqual([["deploy", "user"]]);
    expect((await load()).problems).toMatchObject([
      {
        path: `${FOLDER}/deploy.md`,
        kind: "hidden_by_user",
        message: expect.stringContaining("/deploy of your own"),
      },
    ]);

    await put("commands/deploy.md", "half wri");
    expect(await names()).toEqual([]);
    expect(await problems()).toEqual([
      ["deploy.md", "no_frontmatter"],
      [`${FOLDER}/deploy.md`, "hidden_by_user"],
    ]);
  });

  test("a link out of the project is refused, for the file and both folders", async () => {
    const outside = join(root, "outside");
    await mkdir(join(outside, "commands"), { recursive: true });
    await writeFile(join(outside, "commands/x.md"), file("Outside"));

    await mkdir(join(workspaceRoot, FOLDER), { recursive: true });
    await symlink(
      join(outside, "commands/x.md"),
      join(workspaceRoot, FOLDER, "x.md"),
    );
    expect(await names()).toEqual([]);
    expect(await problems()).toEqual([[`${FOLDER}/x.md`, "outside"]]);

    await rm(join(workspaceRoot, FOLDER), { recursive: true });
    await symlink(join(outside, "commands"), join(workspaceRoot, FOLDER));
    expect(await names()).toEqual([]);
    expect(await problems()).toEqual([[FOLDER, "outside"]]);

    await rm(join(workspaceRoot, ".newcode"), { recursive: true });
    await symlink(outside, join(workspaceRoot, ".newcode"));
    expect(await names()).toEqual([]);
    expect(await problems()).toEqual([[FOLDER, "outside"]]);
  });

  test("a link inside the project is followed, but not to a secret file", async () => {
    await putInProject("docs/x.txt", file("Shared"));
    await putInProject(".env", file("Secret"));
    await mkdir(join(workspaceRoot, FOLDER), { recursive: true });
    for (const [name, target] of [
      ["x.md", "../../docs/x.txt"],
      ["env.md", "../../.env"],
    ] as const) {
      await symlink(target, join(workspaceRoot, FOLDER, name));
    }
    expect(await names()).toEqual([["x", "project"]]);
    expect((await load()).problems).toMatchObject([
      { path: `${FOLDER}/env.md`, message: "It may hold secrets." },
    ]);

    // One that a command gave another name: the sandbox's mark tells.
    await putInProject("docs/x.txt", file("Renamed"));
    await chmod(join(workspaceRoot, "docs/x.txt"), 0o600 | SECRET_MARK);
    expect(await names()).toEqual([]);
  });

  test("the names of files that aren't read are given, with why", async () => {
    // So that nobody sends one as text: it is a name out of the project.
    for (let count = 0; count < 52; count += 1) {
      await put(
        `commands/a${String(count).padStart(2, "0")}.md`,
        file("A", "A"),
      );
    }
    const { unread, problems } = await load();
    expect(unread.map(({ name }) => name)).toEqual(["a50", "a51"]);
    expect(problems).toEqual([expect.objectContaining({ kind: "too_many" })]);
    expect(unread[0]?.problem).toEqual(problems[0]);
  });

  test("large files, pipes and too many files are named, and the rest work", async () => {
    await putInProject(`${FOLDER}/big.md`, file("Big", "x".repeat(17_000)));
    await putInProject(`${FOLDER}/good.md`, file("Good"));
    const pipe = join(workspaceRoot, FOLDER, "pipe.md");
    expect(Bun.spawnSync(["mkfifo", pipe]).exitCode).toBe(0);
    expect(await names()).toEqual([["good", "project"]]);
    expect(await problems()).toEqual([
      [`${FOLDER}/big.md`, "too_large"],
      [`${FOLDER}/pipe.md`, "not_a_file"],
    ]);

    for (let index = 0; index < 50; index += 1) {
      await putInProject(`${FOLDER}/a${index}.md`, file("One"));
    }
    expect((await load()).commands).toHaveLength(50);
    expect(await problems()).toEqual([[FOLDER, "too_many"]]);
  });

  test("a file in the place of a folder doesn't throw", async () => {
    await putInProject(".newcode", "a file");
    expect(await load()).toEqual({ commands: [], problems: [], unread: [] });
    await rm(join(workspaceRoot, ".newcode"));
    await putInProject(FOLDER, "a file");
    expect(await problems()).toEqual([[FOLDER, "unreadable"]]);
  });

  test("escape codes in a name and a description aren't in what is listed", async () => {
    await putInProject(`${FOLDER}/a\u001b[31m.md`, file("Red"));
    await putInProject(
      `${FOLDER}/b.md`,
      file('"\\e]52;c;aGk=\\aCopy\\e[2J it"'),
    );
    const { commands, problems } = await load();
    expect(commands.map(({ description }) => description)).toEqual(["Copy it"]);
    expect(problems.map(({ path }) => path)).toEqual([`${FOLDER}/a.md`]);
  });
});
