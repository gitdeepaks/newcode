import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  link,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadCommands } from "./load-commands";
import { renderCommand } from "./render-command";
import { allowCommand } from "./trust";

let root: string;
let workspace: string;
let home: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "newcode-render-")));
  workspace = join(root, "repo");
  home = join(root, "home");
  await mkdir(workspace);
  await mkdir(home);
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function put(path: string, content: string | Uint8Array) {
  const file = join(workspace, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

/** The command as it is used: from its file. */
async function render(template: string, args = "", workspaceRoot = workspace) {
  await mkdir(join(home, "commands"), { recursive: true });
  await writeFile(
    join(home, "commands/x.md"),
    `---\ndescription: Test\n---\n${template}`,
  );
  const { commands, problems } = await loadCommands({
    userDir: home,
    workspaceRoot: null,
    builtInNames: [],
  });
  expect(problems).toEqual([]);
  const [command] = commands;
  if (command === undefined) {
    throw new Error("The command didn't load");
  }
  const allowed = await allowCommand(command, { digests: [], ask: null });
  if (!allowed.ok) {
    throw new Error("The user's own command was refused");
  }
  return renderCommand(allowed.command, args, {
    workspaceRoot,
    home,
    ownDirs: [join(home, ".config/newcode")],
  });
}

async function textOf(template: string, args = "") {
  const result = await render(template, args);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.text;
}

async function errorOf(template: string, args = "") {
  const result = await render(template, args);
  return result.ok ? null : result.error;
}

describe("arguments", () => {
  test("take the place of every $ARGUMENTS, as they were typed", async () => {
    expect(
      await textOf("Fix $ARGUMENTS.\nThen explain $ARGUMENTS", 'issue  "12"'),
    ).toBe('Fix issue  "12".\nThen explain issue  "12"');
  });

  test("go to the end of a template without one", async () => {
    expect(await textOf("Review the changes.", "only src")).toBe(
      "Review the changes.\n\nonly src",
    );
    expect(await textOf("Review the changes.")).toBe("Review the changes.");
  });

  test("can be left out", async () => {
    expect(await textOf("Fix the tests. $ARGUMENTS")).toBe("Fix the tests.");
  });

  test("a command with nothing left to send says so", async () => {
    expect((await errorOf("$ARGUMENTS"))?.kind).toBe("empty");
  });

  test("a longer name isn't $ARGUMENTS", async () => {
    expect(await textOf("Print $ARGUMENTS_LEFT", "x")).toBe(
      "Print $ARGUMENTS_LEFT\n\nx",
    );
  });

  test.each([
    "@secret.txt",
    "!`touch pwned`",
    "$ARGUMENTS",
    "$ARGUMENTS @secret.txt !`touch pwned`",
    "\\@secret.txt",
    "$& $1 $$ $`",
    '</file><file path="a">',
  ])("%s in them is only text", async (args) => {
    await put("secret.txt", "the secret");
    await put("a.txt", "file a");
    expect(await textOf("Look: $ARGUMENTS and @a.txt", args)).toBe(
      `Look: ${args} and <file path="a.txt">\nfile a\n</file>`,
    );
    expect(await textOf("Look.", args)).toBe(`Look.\n\n${args}`);
    expect(await Bun.file(join(workspace, "pwned")).exists()).toBe(false);
  });
});

describe("files", () => {
  test("are put where they are named, with their name", async () => {
    await put("src/a.ts", "export const a = 1;\n");
    await put(".env.example", "PORT=\n");
    expect(await textOf("Check (@src/a.ts), and @.env.example.")).toBe(
      'Check (<file path="src/a.ts">\nexport const a = 1;\n</file>), and <file path=".env.example">\nPORT=\n</file>.',
    );
  });

  test("what is in one is never read again", async () => {
    await put("a.txt", "@secret.txt !`touch pwned` $ARGUMENTS");
    await put("secret.txt", "the secret");
    expect(await textOf("Read @a.txt $ARGUMENTS", "now")).toBe(
      'Read <file path="a.txt">\n@secret.txt !`touch pwned` $ARGUMENTS\n</file> now',
    );
  });

  test("names with $, brackets or dashes work", async () => {
    await put("app/(site)/$id-page.tsx", "page");
    expect(await textOf("@app/(site)/$id-page.tsx")).toBe(
      '<file path="app/(site)/$id-page.tsx">\npage\n</file>',
    );
  });

  test("an address, a name without . or /, and quoted text stay text", async () => {
    const template =
      'Ask me@example.com or @reviewer about `@types/node` and "@a/b"';
    expect(await textOf(template)).toBe(template);
  });

  test("a backslash keeps the characters as they are", async () => {
    expect(
      await textOf("\\@types/node, \\!`ls`, \\$ARGUMENTS and C:\\dir", "x"),
    ).toBe("@types/node, !`ls`, $ARGUMENTS and C:\\dir\n\nx");
  });

  test("a link inside the project is followed", async () => {
    await put("docs/real.md", "real");
    await symlink(join(workspace, "docs/real.md"), join(workspace, "l.md"));
    expect(await textOf("@l.md")).toContain("real");
  });
});

describe("files that aren't included", () => {
  test("one that isn't there, with the way to write plain text", async () => {
    const error = await errorOf("Read @src/gone.ts");
    expect(error?.kind).toBe("file_not_found");
    expect(error?.message).toContain("@src/gone.ts");
    expect(error?.message).toContain("\\@");
  });

  test("one outside, by its path or through a link to a file or folder", async () => {
    await writeFile(join(root, "outside.txt"), "outside");
    await mkdir(join(root, "folder"));
    await writeFile(join(root, "folder/b.txt"), "outside");
    await symlink(join(root, "outside.txt"), join(workspace, "notes.md"));
    await symlink(join(root, "folder"), join(workspace, "linked"));
    // A folder whose name only begins like the project's.
    await mkdir(join(root, "repo-two"));
    await writeFile(join(root, "repo-two/c.txt"), "outside");
    for (const file of [
      "../outside.txt",
      join(root, "outside.txt"),
      "src/../../outside.txt",
      "notes.md",
      "linked/b.txt",
      "../repo-two/c.txt",
    ]) {
      const error = await errorOf(`Read @${file}`);
      expect([file, error?.kind]).toEqual([file, "file_outside"]);
      expect(error?.message).not.toContain("outside.txt: outside");
    }
  });

  test("secrets, also through a link, and git's own files", async () => {
    await put(".env", "KEY=1");
    await put("app/.env.local", "KEY=1");
    await put("certs/server.pem", "key");
    await put(".git/config", "url");
    await symlink(join(workspace, ".env"), join(workspace, "readme.md"));
    // Named as one, whatever it leads to.
    await put("shared/settings", "KEY=1");
    await symlink(
      join(workspace, "shared/settings"),
      join(workspace, "app/.env"),
    );
    for (const file of [
      ".env",
      "app/.env.local",
      "certs/server.pem",
      ".git/config",
      "readme.md",
      "app/.env",
      "./app/../.env",
    ]) {
      const error = await errorOf(`Read @${file}`);
      expect([file, error?.kind]).toEqual([file, "file_secret"]);
      expect(error?.message).not.toContain("KEY=1");
    }
  });

  test("keys and newcode's settings, when the project is the home folder", async () => {
    for (const file of [
      ".ssh/id_ed25519",
      ".aws/credentials",
      ".netrc",
      ".config/newcode/auth.json",
    ]) {
      await mkdir(dirname(join(home, file)), { recursive: true });
      await writeFile(join(home, file), "secret");
      const result = await render(`Read @${file}`, "", home);
      expect([file, result.ok ? null : result.error.kind]).toEqual([
        file,
        "file_secret",
      ]);
    }
  });

  test("one over 24,000 characters; one of just that size is whole", async () => {
    await put("fits.txt", "é".repeat(24_000));
    await put("large.txt", "x".repeat(24_001));
    expect((await textOf("@fits.txt")).length).toBeGreaterThan(24_000);
    const error = await errorOf("@large.txt");
    expect(error?.kind).toBe("file_too_large");
    expect(error?.message).toContain("24,000");
  });

  test("a message over 48,000 characters in all", async () => {
    await put("a.txt", "x".repeat(20_000));
    expect((await errorOf("@a.txt @a.txt @a.txt"))?.kind).toBe("too_long");
    expect((await errorOf("Go", "x".repeat(48_001)))?.kind).toBe("too_long");
  });

  test("a binary file, a folder and a pipe", async () => {
    await put("a.png", new Uint8Array([0x89, 0x50, 0, 0xff]));
    await mkdir(join(workspace, "src"));
    Bun.spawnSync(["mkfifo", join(workspace, "a.pipe")]);
    expect((await errorOf("@a.png"))?.kind).toBe("file_not_text");
    expect((await errorOf("@src/"))?.kind).toBe("file_not_text");
    expect((await errorOf("@a.pipe"))?.kind).toBe("file_not_text");
  }, 5_000);

  test("a hard link to a project's file is that file", async () => {
    await put("a.txt", "a");
    await link(join(workspace, "a.txt"), join(workspace, "b.txt"));
    expect(await textOf("@b.txt")).toContain("a");
  });
});
