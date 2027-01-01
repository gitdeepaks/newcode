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
import { withoutGitEnv } from "@newcode/shared";
import { SECRET_MARK } from "../sandbox/secret-marks";
import { discoverProjectContext, formatTree } from "./discover";
import {
  INSTRUCTION_FILE_MAX_CHARS,
  PROJECT_INSTRUCTIONS_MAX_CHARS,
  projectContextSchema,
} from "./schema";

let root: string;
let home: string;
let repo: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "newcode-context-")));
  home = join(root, "home");
  repo = join(home, "code", "repo");
  await mkdir(repo, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

async function gitInit(directory: string) {
  const proc = Bun.spawn(["git", "init", "-q", "-b", "main"], {
    cwd: directory,
    env: withoutGitEnv(),
    stdout: "ignore",
    stderr: "ignore",
  });
  expect(await proc.exited).toBe(0);
}

const fixedNow = new Date(2026, 11, 11, 9, 30);

describe("discoverProjectContext instructions", () => {
  test("walks from the git root down to the workspace, most general first", async () => {
    await gitInit(repo);
    await put(join(home, ".config/newcode/AGENTS.md"), "user rules");
    await put(join(home, ".claude/CLAUDE.md"), "claude user rules");
    await put(join(repo, "AGENTS.md"), "root rules");
    await put(join(repo, "CLAUDE.md"), "ignored: AGENTS.md wins");
    await put(join(repo, "packages/app/CLAUDE.md"), "app rules");
    await put(join(repo, "packages/app/.newcode/instructions.md"), "extra");
    await put(join(repo, "packages/other/AGENTS.md"), "not on the path");

    const context = await discoverProjectContext({
      workspaceRoot: join(repo, "packages/app"),
      homeDir: home,
      readClaudeMd: true,
      now: fixedNow,
    });

    expect(context.instructions).toEqual([
      {
        path: "~/.config/newcode/AGENTS.md",
        scope: "user",
        content: "user rules",
      },
      { path: "AGENTS.md", scope: "project", content: "root rules" },
      {
        path: "packages/app/CLAUDE.md",
        scope: "project",
        content: "app rules",
      },
      {
        path: "packages/app/.newcode/instructions.md",
        scope: "project",
        content: "extra",
      },
    ]);
  });

  test("reads ~/.claude/CLAUDE.md only when the user says so", async () => {
    await put(join(home, ".claude/CLAUDE.md"), "claude user rules");
    const options = { workspaceRoot: repo, homeDir: home };

    const byDefault = await discoverProjectContext(options);
    const allowed = await discoverProjectContext({
      ...options,
      readClaudeMd: true,
    });

    expect(byDefault.instructions).toEqual([]);
    expect(allowed.instructions).toEqual([
      {
        path: "~/.claude/CLAUDE.md",
        scope: "user",
        content: "claude user rules",
      },
    ]);
  });

  test("follows a link within the repository, and no further", async () => {
    await gitInit(repo);
    await put(join(root, "elsewhere/notes.md"), "not the project's");
    await put(join(root, "elsewhere/instructions.md"), "not the project's");
    // Its path begins like the repository's, but it isn't in it.
    await put(join(home, "code/repo-2/AGENTS.md"), "not the project's");
    await put(join(repo, ".env"), "SECRET=1");
    await put(join(repo, "docs/rules.md"), "shared rules");
    const link = async (from: string, to: string) => {
      await mkdir(dirname(join(repo, from)), { recursive: true });
      await symlink(to, join(repo, from));
    };
    await link("AGENTS.md", join(root, "elsewhere/notes.md"));
    await link("CLAUDE.md", "docs/rules.md");
    await link(".newcode", join(root, "elsewhere"));
    await link("a/AGENTS.md", "../../repo-2/AGENTS.md");
    await link("a/b/AGENTS.md", "../../.env");
    await link("a/b/c/AGENTS.md", "../../../.git/config");

    const context = await discoverProjectContext({
      workspaceRoot: join(repo, "a/b/c"),
      homeDir: null,
    });

    expect(context.instructions).toEqual([
      { path: "CLAUDE.md", scope: "project", content: "shared rules" },
    ]);
  });

  test("passes over a secret that was given their name", async () => {
    await gitInit(repo);
    await put(join(repo, "AGENTS.md"), "KEY=1");
    await chmod(join(repo, "AGENTS.md"), 0o600 | SECRET_MARK);
    await put(join(repo, "CLAUDE.md"), "rules");
    const context = await discoverProjectContext({
      workspaceRoot: repo,
      homeDir: null,
    });
    expect(context.instructions).toEqual([
      { path: "CLAUDE.md", scope: "project", content: "rules" },
    ]);
  });

  test("the same for the user's own file and its folder", async () => {
    await put(join(root, "elsewhere/AGENTS.md"), "not newcode's");
    const folder = join(home, ".config/newcode");
    await put(join(folder, "rules.md"), "user rules");
    const discover = () =>
      discoverProjectContext({ workspaceRoot: repo, homeDir: home });

    await symlink(join(root, "elsewhere/AGENTS.md"), join(folder, "AGENTS.md"));
    expect((await discover()).instructions).toEqual([]);

    await rm(join(folder, "AGENTS.md"));
    await symlink("rules.md", join(folder, "AGENTS.md"));
    expect((await discover()).instructions).toMatchObject([
      { path: "~/.config/newcode/AGENTS.md", content: "user rules" },
    ]);
  });

  test("a pipe or a binary file with that name doesn't stop the start", async () => {
    await gitInit(repo);
    Bun.spawnSync(["mkfifo", join(repo, "AGENTS.md")]);
    await mkdir(join(repo, "app"));
    await writeFile(join(repo, "app/AGENTS.md"), Buffer.from([1, 0, 2]));

    const context = await discoverProjectContext({
      workspaceRoot: join(repo, "app"),
      homeDir: home,
    });
    expect(context.instructions).toEqual([]);
  }, 3_000);

  test("skips user files when homeDir is null, and empty files always", async () => {
    await put(join(home, ".claude/CLAUDE.md"), "claude user rules");
    await put(join(repo, "AGENTS.md"), "  \n");

    const context = await discoverProjectContext({
      workspaceRoot: repo,
      homeDir: null,
      readClaudeMd: true,
    });

    expect(context.instructions).toEqual([]);
  });

  test("caps each file, then the total, cutting the most general files first", async () => {
    await gitInit(repo);
    const workspace = join(repo, "a/b");
    await put(join(home, ".config/newcode/AGENTS.md"), "u".repeat(20_000));
    await put(join(repo, "AGENTS.md"), "r".repeat(20_000));
    await put(join(repo, "a/AGENTS.md"), "a".repeat(20_000));
    await put(join(workspace, "AGENTS.md"), "b".repeat(30_000));

    const context = await discoverProjectContext({
      workspaceRoot: workspace,
      homeDir: home,
    });
    const [user, rootFile, middle, nearest] = context.instructions;

    // Nearest: capped at the per-file limit (24,000), with a note.
    expect(
      nearest?.content.startsWith("b".repeat(INSTRUCTION_FILE_MAX_CHARS)),
    ).toBe(true);
    expect(nearest?.content).toContain(
      "[truncated: a/b/AGENTS.md has 30000 characters",
    );
    // Next out fits whole: 24,000 + 20,000 = 44,000 of 48,000.
    expect(middle?.content).toBe("a".repeat(20_000));
    // Root gets the last 4,000; the user file gets nothing but the note.
    expect(rootFile?.content.startsWith("r".repeat(4_000))).toBe(true);
    expect(rootFile?.content).toContain("only the first 4000 are included");
    expect(user?.content).toStartWith(
      "\n\n[truncated: ~/.config/newcode/AGENTS.md",
    );

    const kept = [user, rootFile, middle, nearest].reduce(
      (total, file) =>
        total + (file?.content.match(/[urab]{100,}/)?.[0].length ?? 0),
      0,
    );
    expect(kept).toBe(PROJECT_INSTRUCTIONS_MAX_CHARS);
    expect(projectContextSchema.safeParse(context).success).toBe(true);
  });
});

describe("discoverProjectContext environment", () => {
  test("describes a git workspace", async () => {
    await gitInit(repo);
    await put(join(repo, "README.md"), "# Repo");
    await put(join(repo, "src/index.ts"), "export {};");
    await put(join(repo, "src/lib/util.ts"), "export {};");
    await put(join(repo, ".gitignore"), "dist/\n");
    await put(join(repo, "dist/out.js"), "ignored");

    const { environment } = await discoverProjectContext({
      workspaceRoot: repo,
      homeDir: home,
      now: fixedNow,
    });

    expect(environment).toMatchObject({
      workingDirectory: "~/code/repo",
      date: "2026-12-11",
      // README.md, .gitignore and the untracked src/ directory.
      git: { branch: "main", changedPaths: 3 },
      tree: "src/\n  lib/\n  index.ts\n.gitignore\nREADME.md",
    });
    expect(environment.os.length).toBeGreaterThan(0);
  });

  test("lists a plain directory without git, skipping dot entries and node_modules", async () => {
    await put(join(repo, "notes.txt"), "hi");
    await put(join(repo, "docs/guide.md"), "hi");
    await put(join(repo, "node_modules/x/index.js"), "hi");
    await put(join(repo, ".env"), "SECRET=1");

    const { environment } = await discoverProjectContext({
      workspaceRoot: repo,
      homeDir: null,
      now: fixedNow,
    });

    expect(environment.git).toBeNull();
    expect(environment.workingDirectory).toBe(repo);
    expect(environment.tree).toBe("docs/\n  guide.md\nnotes.txt");
  });

  // Attack 1: until the user says yes, newcode sends nothing of such a file.
  test.each(["commands", "agents"])(
    "a project's %s aren't in the tree, also where links lead",
    async (kind) => {
      await put(join(repo, kind, "okapi.md"), "first");
      await put(join(repo, "docs/zebra.md"), "second");
      await put(join(repo, "docs/guide.md"), "none");
      await mkdir(join(repo, ".newcode"));
      await symlink(join(repo, kind), join(repo, ".newcode", kind));
      await symlink(join(repo, "docs/zebra.md"), join(repo, kind, "z.md"));

      const untracked = await discoverProjectContext({ workspaceRoot: repo });
      expect(untracked.environment.tree).toContain("guide.md");
      expect(untracked.environment.tree).not.toMatch(/okapi|zebra|z\.md/);

      await gitInit(repo);
      const tracked = await discoverProjectContext({ workspaceRoot: repo });
      expect(tracked.environment.tree).toContain("guide.md");
      expect(tracked.environment.tree).not.toMatch(/okapi|zebra|z\.md/);
    },
  );
});

describe("formatTree", () => {
  test("lists at most 12 children per directory", () => {
    const paths = Array.from(
      { length: 15 },
      (_, i) => `docs/file-${String(i).padStart(2, "0")}.md`,
    );

    expect(formatTree(paths).split("\n")).toEqual([
      "docs/",
      ...Array.from(
        { length: 12 },
        (_, i) => `  file-${String(i).padStart(2, "0")}.md`,
      ),
      "  … 3 more",
    ]);
  });

  test("stays within its character budget", () => {
    const paths = Array.from({ length: 400 }, (_, i) => `dir-${i}/file.ts`);

    const tree = formatTree(paths);

    expect(tree.length).toBeLessThanOrEqual(1_600);
    expect(tree).toMatch(/… \d+ more lines$/);
  });
});
