import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { describeGrep } from "./model-output";
import { gitDiff, glob, grep, listDirectory } from "./runners";

let workspace: string;
const savedPath = process.env.PATH;

beforeAll(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), "newcode-tools-")));
  await mkdir(join(workspace, "src"));
  await writeFile(
    join(workspace, "src/cart.ts"),
    'const total = 1;\nconst url = "http://x:80"; // total\n',
  );
  await writeFile(join(workspace, "notes.md"), "The Total is 3\n");
  // A machine without ripgrep, whatever this one has installed.
  process.env.PATH = workspace;
});

afterAll(async () => {
  process.env.PATH = savedPath;
  await rm(workspace, { recursive: true, force: true });
});

describe("grep on a machine without ripgrep", () => {
  test("really has none on the PATH", () => {
    expect(Bun.which("rg")).toBeNull();
  });

  test("finds matches by path, line and text", async () => {
    const { matches } = await grep(workspace, { pattern: "total" });

    expect(matches).toEqual([
      {
        path: "src/cart.ts",
        line: 1,
        text: "const total = 1;",
      },
      {
        path: "src/cart.ts",
        line: 2,
        text: 'const url = "http://x:80"; // total',
      },
    ]);
  });

  test("finds matches in a single file", async () => {
    const { matches } = await grep(workspace, {
      pattern: "total",
      path: "src/cart.ts",
    });

    expect(matches.map(({ line }) => line)).toEqual([1, 2]);
  });

  test("applies the glob and ignores case", async () => {
    const { matches } = await grep(workspace, {
      pattern: "total",
      glob: "*.md",
      caseInsensitive: true,
    });

    expect(matches.map(({ text }) => text)).toEqual(["The Total is 3"]);
  });

  test("returns nothing, not an error, when nothing matches", async () => {
    expect(await grep(workspace, { pattern: "missing" })).toEqual({
      matches: [],
      truncated: false,
    });
  });

  test("reports a bad pattern", async () => {
    await expect(grep(workspace, { pattern: "(" })).rejects.toThrow("regex");
  });

  test("glob finds files", async () => {
    expect(await glob(workspace, { pattern: "**/*.ts" })).toEqual({
      paths: ["src/cart.ts"],
      truncated: false,
    });
  });
});

describe("search tools and files that may hold secrets", () => {
  let repo: string;
  const VALUE = "hunter2";

  async function git(...args: string[]) {
    const proc = Bun.spawn(
      ["git", "-c", "user.name=a", "-c", "user.email=a@b.c", ...args],
      {
        cwd: repo,
        env: { ...withoutGitEnv(), PATH: savedPath },
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    expect(await proc.exited).toBe(0);
  }

  beforeEach(async () => {
    process.env.PATH = savedPath;
    repo = await realpath(await mkdtemp(join(tmpdir(), "newcode-secret-")));
    for (const file of [
      "a.ts",
      ".env",
      ".env.example",
      "app/.env.local",
      "server.key",
    ]) {
      await Bun.write(join(repo, file), `KEY=${VALUE}\n`);
    }
    await symlink(".env", join(repo, "notes.txt"));
    await git("init", "-q");
    await git("add", "-Af");
    await git("commit", "-qm", "x");
  });
  afterEach(() => rm(repo, { recursive: true, force: true }));

  test("grep skips them and names them, however they are reached", async () => {
    const all = await grep(repo, { pattern: "KEY", glob: "**/{.env*,*.key}" });
    expect(all.matches.map(({ path }) => path)).toEqual([".env.example"]);
    expect(all.skipped).toEqual({
      files: [".env", "app/.env.local", "server.key"],
      fileCount: 3,
    });
    for (const path of [".env", "notes.txt", "server.key"]) {
      const { matches, skipped } = await grep(repo, { pattern: "KEY", path });
      expect([matches, skipped?.fileCount]).toEqual([[], 1]);
    }
  });

  test("grep says the same whether or not they match", async () => {
    // Or a search could guess a secret letter by letter.
    const path = ".env";
    expect(await grep(repo, { pattern: `KEY=${VALUE}`, path })).toEqual(
      await grep(repo, { pattern: "KEY=no", path }),
    );
  });

  test("git_diff leaves them out and names them", async () => {
    for (const file of ["a.ts", ".env", "server.key"]) {
      await Bun.write(join(repo, file), `KEY=${VALUE}2\nfrom ${file}\n`);
    }
    for (const staged of [false, true]) {
      if (staged) {
        await git("add", "-A");
      }
      const { diff, skipped } = await gitDiff(repo, { staged });
      expect(diff).toContain("from a.ts");
      expect(diff).not.toContain("from .env");
      expect(diff).not.toContain("from server.key");
      expect(skipped).toEqual({ files: [".env", "server.key"], fileCount: 2 });
    }
    // From a folder below the root, and with a wildcard.
    expect((await gitDiff(join(repo, "app"), { staged: true })).diff).toContain(
      "from a.ts",
    );
    expect((await gitDiff(repo, { staged: true, path: ".en*" })).diff).toBe("");
  });

  test("git_diff shows one that is named, which was asked about", async () => {
    await Bun.write(join(repo, ".env"), "KEY=new\n");
    const { diff, skipped } = await gitDiff(repo, { path: ".env" });
    expect(diff).toContain("+KEY=new");
    expect(skipped).toBeUndefined();
  });

  test("git_diff leaves out a secret that was renamed", async () => {
    await git("mv", ".env", "config.txt");
    const { diff, skipped } = await gitDiff(repo, { staged: true });
    expect(diff).toBe("");
    expect(skipped?.files).toEqual([".env", "config.txt"]);
  });
});

test("the model is told what a search skipped", () => {
  const skipped = { files: [".env"], fileCount: 3 };
  const text = describeGrep({ matches: [], truncated: false, skipped });
  expect(text).toStartWith("No matches.");
  expect(text).toContain("Not searched: .env and 2 more");
  expect(text).toContain("read_file");
});

describe("listing a folder and all in it", () => {
  test("doesn't go into links, which can lead out of the project", async () => {
    const outside = await mkdtemp(join(tmpdir(), "newcode-outside-"));
    const root = join(workspace, "listed");
    await mkdir(join(root, "own"), { recursive: true });
    await writeFile(join(root, "own/a.txt"), "a");
    await writeFile(join(outside, "theirs.txt"), "b");
    await symlink(outside, join(root, "linked"));
    await symlink(root, join(root, "own/circle"));

    const { entries, truncated } = await listDirectory(workspace, {
      path: "listed",
      recursive: true,
    });
    await rm(outside, { recursive: true });
    expect(entries.map(({ name }) => name).sort()).toEqual([
      "linked",
      "own",
      "own/a.txt",
      "own/circle",
    ]);
    expect(truncated).toBe(false);
  });
});
