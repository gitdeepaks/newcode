import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile as readBytes,
  realpath,
  rm,
  symlink,
  writeFile as writeBytes,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createFileReads } from "../edits/file-reads";
import { applyPatch, editFile, multiEdit } from "./edit-tools";
import { gitCommit } from "./git-tools";
import { describeGrep, describeRead } from "./model-output";
import {
  gitDiff,
  gitStatus,
  glob,
  grep,
  listDirectory,
  readFile,
  writeFile,
} from "./runners";

let ws: string;

beforeEach(async () => {
  ws = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-files-")));
});
afterEach(async () => {
  await chmod(path.join(ws, "closed"), 0o700).catch(() => {});
  await rm(ws, { recursive: true, force: true });
});

const at = (file: string) => path.join(ws, file);
const put = (file: string, content: string | Uint8Array) =>
  writeBytes(at(file), content);

const LATIN_1 = Buffer.from("name = caf\xe9\nsize = small\n", "latin1");
const UTF_16 = Buffer.from("\ufeffname = café\n", "utf16le");
const BINARY = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 0xff, 0]);

// Root may read all of it.
describe.skipIf(process.getuid?.() === 0)("what can't be read", () => {
  test("grep gives the matches of the other files, and names it", async () => {
    await put("a.txt", "needle one\n");
    await put("b: 2.txt", "needle two\n");
    await chmod(at("b: 2.txt"), 0);

    const found = await grep(ws, { pattern: "needle" });
    expect(found.matches.map(({ path }) => path)).toEqual(["a.txt"]);
    expect(found.unreadable).toEqual({ files: ["b: 2.txt"], fileCount: 1 });
    expect(describeGrep(found)).toContain("Can't be read: b: 2.txt");

    const none = await grep(ws, { pattern: "absent" });
    expect(none.matches).toEqual([]);
    expect(describeGrep(none)).toContain("Can't be read: b: 2.txt");
  });

  test("grep still fails for a bad pattern, or if all it was given is that", async () => {
    await put("b.txt", "needle two\n");
    await chmod(at("b.txt"), 0);
    await expect(grep(ws, { pattern: "(" })).rejects.toThrow("unclosed group");
    await expect(
      grep(ws, { pattern: "needle", path: "b.txt" }),
    ).rejects.toThrow("Permission denied");
    await expect(grep(ws, { pattern: "needle", path: "gone" })).rejects.toThrow(
      "No such file",
    );
  });

  test("glob and list_directory go around a folder", async () => {
    await put("a.txt", "one\n");
    await mkdir(at("closed"));
    await put("closed/c.txt", "three\n");
    await chmod(at("closed"), 0);

    const found = await glob(ws, { pattern: "**/*.txt" });
    expect(found.paths).toEqual(["a.txt"]);
    expect(found.unreadable).toEqual({ files: ["closed"], fileCount: 1 });

    const listed = await listDirectory(ws, { path: ".", recursive: true });
    await expect(listed.entries.map(({ name }) => name).sort()).toEqual([
      "a.txt",
      "closed",
    ]);
    expect(listed.unreadable).toEqual({ files: ["closed"], fileCount: 1 });
    expect(listDirectory(ws, { path: "closed" })).rejects.toThrow();
  });
});

describe("text that isn't UTF-8", () => {
  test("no tool changes such a file, and each says why", async () => {
    for (const content of [LATIN_1, UTF_16, BINARY]) {
      await put("menu.txt", content);
      const reads = createFileReads();
      await readFile(ws, { path: "menu.txt" }, { reads }).catch(() => {});
      const change = { oldString: "small", newString: "large" };
      const tries = [
        () => editFile(ws, { path: "menu.txt", ...change }, { reads }),
        () => multiEdit(ws, { path: "menu.txt", edits: [change] }, { reads }),
        () => writeFile(ws, { path: "menu.txt", content: "new\n" }, { reads }),
        () =>
          applyPatch(
            ws,
            {
              patch:
                "*** Begin Patch\n*** Update File: menu.txt\n@@\n-size = small\n+size = large\n*** End Patch",
            },
            { reads },
          ),
      ];
      for (const attempt of tries) {
        await expect(attempt()).rejects.toThrow(/menu\.txt.*(UTF-8|binary)/);
      }
      expect(await readBytes(at("menu.txt"))).toEqual(content);
    }
  });

  test("a patch can still delete one", async () => {
    await put("logo.png", BINARY);
    await applyPatch(ws, {
      patch: "*** Begin Patch\n*** Delete File: logo.png\n*** End Patch",
    });
    expect(await Bun.file(at("logo.png")).exists()).toBe(false);
  });

  test("read_file shows what it can, and says that it isn't all", async () => {
    await put("menu.txt", LATIN_1);
    const read = await readFile(ws, { path: "menu.txt" });
    expect(read.content).toContain("size = small");
    expect(read.notUtf8).toBe(true);
    expect(describeRead(read)).toContain("isn't UTF-8");
  });

  test("read_file refuses UTF-16 and binary files", async () => {
    await put("menu.txt", UTF_16);
    await expect(readFile(ws, { path: "menu.txt" })).rejects.toThrow("UTF-16");
    await put("logo.png", BINARY);
    await expect(readFile(ws, { path: "logo.png" })).rejects.toThrow("binary");
  });

  test("UTF-8 with a byte order mark stays as it was", async () => {
    await put("menu.txt", "\ufeffname = café\nsize = small\n");
    await editFile(ws, {
      path: "menu.txt",
      oldString: "small",
      newString: "large",
    });
    expect(await readBytes(at("menu.txt"), "utf8")).toBe(
      "\ufeffname = café\nsize = large\n",
    );
  });
});

describe("what is no regular file", () => {
  test("a named pipe is refused at once, also through a link", async () => {
    Bun.spawnSync(["mkfifo", at("pipe")]);
    await symlink("pipe", at("link"));
    for (const file of ["pipe", "link"]) {
      const edit = { oldString: "a", newString: "b" };
      const tries = [
        () => readFile(ws, { path: file }),
        () => editFile(ws, { path: file, ...edit }),
        () => writeFile(ws, { path: file, content: "new" }),
        () =>
          applyPatch(ws, {
            patch: `*** Begin Patch\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch`,
          }),
      ];
      for (const attempt of tries) {
        await expect(attempt()).rejects.toThrow("isn't a regular file");
      }
    }
  }, 3_000);

  test("a folder is named as one", async () => {
    await mkdir(at("src"));
    await expect(readFile(ws, { path: "src" })).rejects.toThrow(
      "is a directory",
    );
  });
});

describe("names and files in git", () => {
  function git(...args: string[]): string {
    const ran = Bun.spawnSync(["git", ...args], {
      cwd: ws,
      env: withoutGitEnv(),
    });
    if (ran.exitCode !== 0) {
      throw new Error(ran.stderr.toString());
    }
    return ran.stdout.toString();
  }
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    git("config", "commit.gpgsign", "false");
  });

  const NAMES = [
    "नमस्ते.txt",
    "with space.txt",
    'with "quotes".txt',
    "with -> arrow.txt",
    "two\nlines.txt",
  ];

  test("git_status gives names that the other tools take", async () => {
    for (const name of NAMES) {
      await put(name, "one\n");
    }
    const status = await gitStatus(ws, {});
    expect(status.untracked).toEqual([...NAMES].sort());
    for (const name of status.untracked) {
      expect((await readFile(ws, { path: name })).content).toBe("one\n");
    }

    git("add", "-A");
    git("commit", "-qm", "first");
    git("mv", "नमस्ते.txt", "कार्ट.txt");
    await put("with space.txt", "two\n");
    expect(await gitStatus(ws, {})).toEqual({
      branch: "main",
      clean: false,
      changed: ["with space.txt", "कार्ट.txt"],
      staged: ["कार्ट.txt"],
      unstaged: ["with space.txt"],
      untracked: [],
    });
  });

  test("git_diff names files as they are", async () => {
    await put("नमस्ते.txt", "one\n");
    git("add", "-A");
    git("commit", "-qm", "first");
    await put("नमस्ते.txt", "two\n");
    expect((await gitDiff(ws, {})).diff).toContain("+++ b/नमस्ते.txt");
  });

  test("git_commit commits nothing if a file it names isn't there", async () => {
    await put(".gitignore", "*.log\n");
    git("add", "-A");
    git("commit", "-qm", "first");
    await put("staged.txt", "one\n");
    await put("new.txt", "one\n");
    await put("debug.log", "one\n");
    git("add", "staged.txt");

    for (const [file, why] of [
      ["missing.txt", "missing.txt doesn't exist"],
      ["debug.log", "debug.log is ignored"],
    ] as const) {
      const result = await gitCommit(ws, {
        message: "second",
        files: ["new.txt", file],
      });
      expect(result.done).toBe(false);
      expect(result.output).toContain(why);
    }
    expect(git("log", "--format=%s").trim()).toBe("first");
    expect(git("diff", "--cached", "--name-only").trim()).toBe("staged.txt");
  });

  test("git_commit takes deleted files, staged or not, and unusual names", async () => {
    const files = ["[a].txt", "gone.txt", "removed.txt", "नमस्ते.txt"];
    for (const name of [...files, "a.txt"]) {
      await put(name, "one\n");
    }
    git("add", "-A");
    git("commit", "-qm", "first");
    await rm(at("gone.txt"));
    git("rm", "-q", "removed.txt");
    await put("[a].txt", "two\n");
    await put("a.txt", "two\n");
    await put("नमस्ते.txt", "two\n");

    const result = await gitCommit(ws, { message: "second", files });
    expect(result.done).toBe(true);
    const status = await gitStatus(ws, {});
    expect(status.changed).toEqual(["a.txt"]);
  });
});
