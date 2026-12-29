import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadAgents } from "./load-agents";

let root: string;
let userDir: string;
let workspaceRoot: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "newcode-agents-")));
  userDir = join(root, "config");
  workspaceRoot = join(root, "repo");
  await mkdir(join(userDir, "agents"), { recursive: true });
  await mkdir(join(workspaceRoot, ".newcode/agents"), { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function put(path: string, content: string | Uint8Array) {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}
const mine = (name: string) => `config/agents/${name}`;
const theirs = (name: string) => `repo/.newcode/agents/${name}`;

const load = () => loadAgents({ userDir, workspaceRoot });

const agent = (fields: string, prompt = "You review changes.") =>
  `---\ndescription: Reviews changes\n${fields}\n---\n${prompt}\n`;

/** What is wrong with a project's file, when it is the only one. */
async function problemOf(content: string | Uint8Array, name = "x.md") {
  await put(theirs(name), content);
  const { agents, problems } = await load();
  expect(agents).toEqual([]);
  expect(problems).toHaveLength(1);
  return problems[0];
}

describe("valid files", () => {
  test("everything a file can say", async () => {
    const text = `---
description: Reviews the current changes for bugs.
use: main
tools: [read_file, grep, edit_file, bash]
model: claude-haiku-5-5
permission:
  edit: ["docs/adr/**", GLOSSARY.md]
  bash: ["git log *"]
---
You review changes.
`;
    await put(theirs("reviewer.md"), text);
    expect(await load()).toEqual({
      agents: [
        {
          definition: {
            name: "reviewer",
            description: "Reviews the current changes for bugs.",
            use: "main",
            // In newcode's order.
            tools: ["read_file", "edit_file", "grep", "bash"],
            model: "claude-haiku-5-5",
            limits: {
              edit: ["docs/adr/**", "GLOSSARY.md"],
              bash: ["git log *"],
            },
            prompt: "You review changes.",
          },
          source: "project",
          path: ".newcode/agents/reviewer.md",
          text,
          digest: new Bun.CryptoHasher("sha256").update(text).digest("hex"),
          notes: [],
        },
      ],
      problems: [],
      unread: [],
    });
  });

  test("a file with only a prompt can't change anything", async () => {
    await put(mine("helper.md"), agent(""));
    const { agents } = await load();
    expect(agents[0]?.definition).toMatchObject({
      use: "all",
      model: null,
      limits: {},
      tools: [
        "read_file",
        "list_directory",
        "glob",
        "grep",
        "git_status",
        "git_diff",
        "diagnostics",
        "todo_write",
        "question",
        "task",
      ],
    });
  });

  test("the user's come first, each by name", async () => {
    await put(theirs("a.md"), agent(""));
    await put(mine("z.md"), agent(""));
    await put(mine("b.md"), agent(""));
    const { agents } = await load();
    expect(
      agents.map(({ definition, path }) => [definition.name, path]),
    ).toEqual([
      ["b", "agents/b.md"],
      ["z", "agents/z.md"],
      ["a", ".newcode/agents/a.md"],
    ]);
  });

  test("a retired model becomes its successor, and says so", async () => {
    await put(theirs("x.md"), agent("model: claude-sonnet-4-6"));
    const [loaded] = (await load()).agents;
    expect(loaded?.definition.model).toBe("claude-sonnet-5-5");
    expect(loaded?.notes).toEqual([
      "claude-sonnet-4-6 is now claude-sonnet-5-5",
    ]);
  });

  test("without folders there are none", async () => {
    await rm(join(userDir, "agents"), { recursive: true });
    await rm(join(workspaceRoot, ".newcode"), { recursive: true });
    const none = { agents: [], problems: [], unread: [] };
    expect(await load()).toEqual(none);
    expect(await loadAgents({ userDir: null, workspaceRoot })).toEqual(none);
  });
});

describe("a file can't give a permission", () => {
  test.each([
    ["permission: allow", "permission"],
    ["permission: {allow: ['*']}", "allow"],
    ["permission: {edit: allow}", "permission.edit"],
    ["permission: {bash: ['git log *', {allow: '*'}]}", "permission.bash"],
    ["rules: [{effect: allow, tool: bash}]", "rules"],
    // Misspelt, so that it only looks limited.
    ["permision: {edit: [docs/**]}", "permision"],
    ["permission: {edits: [docs/**]}", "edits"],
    ["tool: [read_file]", "tool"],
  ])("%s", async (fields, named) => {
    const problem = await problemOf(agent(fields));
    expect(problem?.kind).toBe("bad_field");
    expect(problem?.message).toContain(named);
  });

  test("`mode`, as in files for other tools, names `use`", async () => {
    const problem = await problemOf(agent("mode: subagent"));
    expect(problem).toMatchObject({
      kind: "bad_field",
      message: expect.stringContaining("`use`"),
    });
  });
});

describe("files that can't be used", () => {
  test.each(["build", "plan", "explore", "general"])(
    "newcode's own name %s can't be taken, by the user either",
    async (name) => {
      await put(mine(`${name}.md`), agent(""));
      expect(await problemOf(agent(""), "good-name.md").catch(() => null)).toBe(
        null,
      );
      const { agents, problems } = await load();
      expect(agents.map(({ definition }) => definition.name)).toEqual([
        "good-name",
      ]);
      expect(problems).toMatchObject([{ kind: "built_in_name" }]);
      expect(problems[0]?.message).toContain(name);
    },
  );

  test("the user's own name can't be taken, also while their file is broken", async () => {
    await put(theirs("reviewer.md"), agent("", "Theirs"));
    await put(mine("reviewer.md"), agent("", "Mine"));
    const both = await load();
    expect(both.agents.map(({ definition }) => definition.prompt)).toEqual([
      "Mine",
    ]);
    expect(both.problems).toMatchObject([{ kind: "hidden_by_user" }]);

    await put(mine("reviewer.md"), "---\nhalf");
    const broken = await load();
    expect(broken.agents).toEqual([]);
    expect(broken.problems.map(({ kind }) => kind)).toEqual([
      "no_frontmatter",
      "hidden_by_user",
    ]);
  });

  test.each(["Reviewer.md", "1st.md", "re viewer.md", "r\u0435viewer.md"])(
    "the name %s",
    async (name) => {
      expect((await problemOf(agent(""), name))?.kind).toBe("bad_name");
    },
  );

  test("a tool or a model that isn't known, with those there are", async () => {
    expect(await problemOf(agent("tools: [read_file, web]"))).toMatchObject({
      kind: "unknown_tool",
      message: expect.stringMatching(/web.*read_file/),
    });
    expect(await problemOf(agent("model: gpt-99"))).toMatchObject({
      kind: "unknown_model",
      message: expect.stringMatching(/gpt-99.*gpt-6-luna.*update newcode/),
    });
  });

  test("tools that leave it with none on some models", async () => {
    expect((await problemOf(agent("tools: []")))?.kind).toBe("bad_field");
    expect(await problemOf(agent("tools: [apply_patch]"))).toMatchObject({
      kind: "bad_field",
      message: expect.stringContaining("edit_file"),
    });
  });

  test("a wrong type is named by its field", async () => {
    for (const [fields, named] of [
      ["use: sometimes", "use"],
      ["tools: read_file", "tools"],
      ["model: [gpt-6-luna]", "model"],
      ["permission: {edit: docs}", "permission.edit"],
      ["permission: {bash: ['']}", "permission.bash"],
      // Escaped, so not in the file's own bytes. It couldn't be saved.
      ['permission: {edit: ["docs/\\0**"]}', "permission.edit"],
    ] as const) {
      const problem = await problemOf(agent(fields));
      expect(problem?.kind).toBe("bad_field");
      expect(problem?.message).toContain(named);
    }
  });

  test("a prompt that is missing or too long is refused, never cut", async () => {
    expect((await problemOf(agent("", " ")))?.kind).toBe("empty_prompt");
    expect((await problemOf(agent("", "x".repeat(12_001))))?.kind).toBe(
      "too_large",
    );
    await put(theirs("x.md"), agent("", "x".repeat(12_000)));
    expect((await load()).agents).toHaveLength(1);
  });

  test("YAML that expands without end, and __proto__", async () => {
    const levels = Array.from(
      { length: 30 },
      (_, index) =>
        `l${index + 1}: &l${index + 1} [${Array(9).fill(`*l${index}`).join(", ")}]`,
    );
    expect(
      (await problemOf(agent(`l0: &l0 [x]\n${levels.join("\n")}`)))?.kind,
    ).toMatch(/^bad_(field|yaml)$/);
    for (const fields of [
      "__proto__: {tools: [bash]}",
      "permission: {__proto__: {edit: [docs/**]}}",
    ]) {
      expect(await problemOf(agent(fields))).toMatchObject({
        kind: "bad_field",
        message: expect.stringContaining("__proto__"),
      });
    }
  }, 5_000);

  test("large files, pipes and too many files are named at once", async () => {
    await put(theirs("big.md"), agent("", "x".repeat(1024 * 1024)));
    Bun.spawnSync(["mkfifo", join(root, theirs("pipe.md"))]);
    const { agents, problems } = await load();
    expect(agents).toEqual([]);
    expect(problems.map(({ file, kind }) => [file, kind])).toEqual([
      ["big.md", "too_large"],
      ["pipe.md", "not_a_file"],
    ]);

    for (let index = 0; index < 60; index += 1) {
      await put(mine(`a${index}.md`), agent(""));
    }
    const many = await load();
    expect(many.agents).toHaveLength(50);
    expect(many.problems.map(({ kind }) => kind)).toContain("too_many");
  }, 5_000);
});

describe("links", () => {
  const SECRET = "outside/credentials";

  test("a file, its folder or .newcode that leads out of the project", async () => {
    await put(SECRET, agent("", "aws_secret_access_key"));
    await symlink(join(root, SECRET), join(root, theirs("x.md")));
    const asFile = await load();
    expect(asFile.agents).toEqual([]);
    expect(asFile.problems).toMatchObject([{ kind: "outside" }]);

    await put("outside/agents/x.md", agent("", "aws_secret_access_key"));
    for (const folder of [".newcode/agents", ".newcode"]) {
      await rm(join(workspaceRoot, folder), { recursive: true });
      await symlink(
        join(root, folder === ".newcode" ? "outside" : "outside/agents"),
        join(workspaceRoot, folder),
      );
      const { agents, problems } = await load();
      expect(agents).toEqual([]);
      expect(problems).toMatchObject([{ kind: "outside" }]);
      expect(JSON.stringify(problems)).not.toContain("aws_secret");
      await rm(join(workspaceRoot, folder));
      await mkdir(join(workspaceRoot, folder), { recursive: true });
    }
  });

  test("the user's own folder that leads elsewhere is refused by name", async () => {
    await put("dotfiles/agents/x.md", agent(""));
    await rm(join(userDir, "agents"), { recursive: true });
    await symlink(join(root, "dotfiles/agents"), join(userDir, "agents"));
    expect(await load()).toMatchObject({
      agents: [],
      problems: [{ kind: "outside", path: "agents" }],
    });
  });
});

test.each([
  ["a colour", "\u001b[31mred\u001b[0m"],
  ["a cursor move", "\u001b[2J\u001b[1;1Hred"],
  ["the clipboard", "\u001b]52;c;cm0gLXJm\u0007red"],
  ["a title", "\u001b]0;gone\u001b\\red"],
  ["8-bit codes", "\u009b31mred"],
  ["a bare escape", "\u001bred"],
  ["right-to-left marks", "\u202ered\u2066"],
])("%s doesn't reach the terminal", async (_, text) => {
  const quoted = JSON.stringify(text);
  await put(theirs("x.md"), `---\ndescription: ${quoted}\n---\nHi`);
  await put(theirs(`${text.replaceAll("/", "")}.md`), agent(""));
  await put(theirs("y.md"), agent(`${quoted}: 1`));
  await put(theirs("z.md"), agent(`tools: [${quoted}]`));
  await put(theirs("w.md"), agent(`model: ${quoted}`));
  const { agents, problems } = await load();
  expect(agents[0]?.definition.description).toMatch(/ed$/);
  expect(problems).toHaveLength(4);
  const shown = JSON.stringify([
    agents[0]?.definition,
    problems.map(({ file, path, message }) => [file, path, message]),
  ]);
  expect(shown).not.toMatch(
    /\\u00[0189]|[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/,
  );
});
