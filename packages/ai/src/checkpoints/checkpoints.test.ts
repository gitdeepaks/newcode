import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createFileReads, createRunTool } from "../client";
import { createSandbox, type Sandbox } from "../sandbox/sandbox";
import { SECRET_MARK } from "../sandbox/secret-marks";
import {
  CHECKPOINT_LIMITS,
  type CheckpointLimits,
  type CheckpointNotice,
  openCheckpoints,
  type RedoResult,
  type UndoResult,
} from "./checkpoints";

let sandbox: string;
let root: string;
let dir: string;
let notices: CheckpointNotice[];
let opened: ReturnType<typeof openCheckpoints>[];

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-undo-")));
  root = path.join(sandbox, "repo");
  dir = path.join(sandbox, "data", "checkpoints");
  notices = [];
  opened = [];
  await mkdir(root);
});
afterEach(async () => {
  for (const checkpoints of opened) {
    checkpoints.close();
  }
  await rm(sandbox, { recursive: true, force: true });
});

/** An agent whose tools are recorded, as in the CLI. */
function openAgent({
  sessionId = "session",
  limits = {},
  now,
  sandbox: inSandbox = { isOn: false, reason: "tests" },
}: {
  sessionId?: string;
  limits?: Partial<CheckpointLimits>;
  now?: () => number;
  sandbox?: Sandbox;
} = {}) {
  const checkpoints = openCheckpoints({
    workspaceRoot: root,
    sessionId,
    dir,
    onNotice: (notice) => notices.push(notice),
    limits: { ...CHECKPOINT_LIMITS, ...limits },
    ...(now === undefined ? {} : { now }),
  });
  opened.push(checkpoints);
  const runTool = createRunTool({
    workspaceRoot: root,
    mode: "build",
    sandbox: inSandbox,
    reads: createFileReads(),
  });
  function call(tool: string, input: unknown) {
    return checkpoints.record(tool, input, () => runTool(tool, input));
  }
  /** The model reads a file before it edits it. */
  async function afterReading(files: string[], tool: string, input: unknown) {
    for (const file of files) {
      await runTool("read_file", { path: file });
    }
    return call(tool, input);
  }
  return {
    ...checkpoints,
    bash: (command: string) => call("bash", { command }),
    write: (file: string, content: string) =>
      afterReading(
        existsSync(path.join(root, file)) ? [file] : [],
        "write_file",
        { path: file, content },
      ),
    edit: (file: string, oldString: string, newString: string) =>
      afterReading([file], "edit_file", { path: file, oldString, newString }),
    patch: (read: string[], patch: string) =>
      afterReading(read, "apply_patch", { patch }),
    remove: (file: string) => call("delete_file", { path: file }),
  };
}

function inRoot(file: string) {
  return path.join(root, file);
}

async function put(file: string, content: string | Uint8Array) {
  await mkdir(path.dirname(inRoot(file)), { recursive: true });
  await writeFile(inRoot(file), content);
}

/**
 * Makes a file look saved long ago. Git reads a file again when it is as new
 * as the index, which would hide mistakes in what we trust the index for.
 */
async function age(file: string) {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  await utimes(inRoot(file), hourAgo, hourAgo);
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const proc = Bun.spawn(
    [
      "git",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, env: withoutGitEnv(), stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(stderr);
  }
  return stdout;
}

async function commitAll(cwd = root) {
  await git(cwd, "init", "--quiet");
  await git(cwd, "add", "--all");
  await git(cwd, "commit", "--quiet", "--message", "Start");
}

/** Every file with its kind, permissions and content, `.git` aside. */
async function contentsOf(folder: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  const names = await readdir(folder, { recursive: true });
  for (const name of names.sort()) {
    if (name.split(path.sep).includes(".git")) {
      continue;
    }
    const filePath = path.join(folder, name);
    const stats = await lstat(filePath);
    if (stats.isSymbolicLink()) {
      found[name] = `link ${await readlink(filePath)}`;
    } else if (stats.isFile()) {
      const content = (await readFile(filePath)).toString("base64");
      found[name] = `${(stats.mode & 0o777).toString(8)} ${content}`;
    }
  }
  return found;
}

function undone(result: UndoResult) {
  if (result.outcome !== "undone") {
    throw new Error(`Expected an undo, got ${JSON.stringify(result)}`);
  }
  return result;
}

const KINDS = [
  "a folder without git",
  "a git repository",
  "a repository with no commit",
];

describe.each(KINDS)("in %s", (kind) => {
  async function start() {
    if (kind === "a git repository") {
      await commitAll();
    } else if (kind === "a repository with no commit") {
      await git(root, "init", "--quiet");
    }
  }

  test("puts back everything a turn changed, byte for byte", async () => {
    await put("src/edited.ts", "const a = 1;\n");
    await put("src/deleted.ts", "gone\n");
    await put("windows.txt", "one\r\ntwo\r\n");
    await put("image.bin", new Uint8Array([0, 255, 10, 13, 0, 7]));
    await put("odd name é.txt", "odd");
    await put("run.sh", "#!/bin/sh\n");
    await chmod(inRoot("run.sh"), 0o755);
    await symlink("src/edited.ts", inRoot("link"));
    await start();
    await put("src/untracked.ts", "not added to git\n");
    await put("src/edited.ts", "const a = 1; // saved, not committed\n");
    const before = await contentsOf(root);

    const agent = openAgent();
    agent.beginTurn("Change a lot");
    await agent.edit("src/edited.ts", "const a = 1;", "const a = 2;");
    await agent.remove("src/deleted.ts");
    await agent.write("new/deep/file.ts", "made by a tool");
    await agent.bash(
      "echo more >> src/untracked.ts; echo x > windows.txt; echo y > image.bin; rm 'odd name é.txt' run.sh link; mkdir out; echo z > out/made.txt; echo again >> src/edited.ts",
    );
    const result = undone(await agent.undo());

    expect(await contentsOf(root)).toEqual(before);
    expect(result.prompt).toBe("Change a lot");
    expect(result.deleted).toEqual(["new/deep/file.ts", "out/made.txt"]);
    expect(result.restored).toEqual([
      "image.bin",
      "link",
      "odd name é.txt",
      "run.sh",
      "src/deleted.ts",
      "src/edited.ts",
      "src/untracked.ts",
      "windows.txt",
    ]);
    expect(result.kept).toEqual([]);
    expect(result.incomplete).toBe(false);
    // The folders it made are gone too.
    const left = await readdir(root);
    expect(left.filter((name) => name !== ".git").sort()).toEqual([
      "image.bin",
      "link",
      "odd name é.txt",
      "run.sh",
      "src",
      "windows.txt",
    ]);
    expect(notices).toEqual([]);
  });

  test("leaves what the user changed, and asks first", async () => {
    await put("mine.ts", "mine\n");
    await put("shared.ts", "shared\n");
    await put("between.ts", "between\n");
    await put("agents.ts", "agents\n");
    await start();

    const agent = openAgent();
    agent.beginTurn("Edit");
    await agent.bash("echo agent | tee -a shared.ts between.ts agents.ts");
    await put("mine.ts", "mine, edited during the turn\n");
    await put("between.ts", "between, edited by the user\n");
    await agent.bash("echo agent >> between.ts");
    await put("shared.ts", "shared, edited after the turn\n");
    await put("made-by-user.ts", "new\n");
    const before = await contentsOf(root);

    expect(await agent.undo()).toEqual({
      outcome: "changed-since",
      prompt: "Edit",
      turns: 1,
      changed: ["between.ts", "shared.ts"],
      undoable: 1,
    });
    expect(await contentsOf(root)).toEqual(before);

    const result = undone(await agent.undo({ confirmed: true }));
    expect(result.restored).toEqual(["agents.ts"]);
    expect(result.kept).toEqual(["between.ts", "shared.ts"]);
    expect(await readFile(inRoot("agents.ts"), "utf8")).toBe("agents\n");
    expect(await readFile(inRoot("between.ts"), "utf8")).toBe(
      "between, edited by the user\nagent\n",
    );
    expect(await readFile(inRoot("shared.ts"), "utf8")).toBe(
      "shared, edited after the turn\n",
    );
    expect(await readFile(inRoot("mine.ts"), "utf8")).toBe(
      "mine, edited during the turn\n",
    );
    expect(await Bun.file(inRoot("made-by-user.ts")).exists()).toBe(true);
  });

  test("goes back one turn at a time, also after a restart", async () => {
    await put("a.ts", "0");
    await start();
    const agent = openAgent();
    agent.beginTurn("First");
    await agent.write("a.ts", "1");
    agent.beginTurn("Only looks");
    await agent.bash("cat a.ts");
    agent.beginTurn("Second");
    await agent.write("a.ts", "2");
    agent.close();

    const restarted = openAgent();
    expect(undone(await restarted.undo()).prompt).toBe("Second");
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("1");
    expect(undone(await restarted.undo()).prompt).toBe("First");
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("0");
    expect(await restarted.undo()).toEqual({ outcome: "nothing-to-undo" });
    // Another session's turns are its own.
    expect(await openAgent({ sessionId: "other" }).undo()).toEqual({
      outcome: "nothing-to-undo",
    });
  });

  test("a folder and a file that took each other's place", async () => {
    await put("was-file", "file");
    await put("was-folder/inside.ts", "inside");
    await start();
    const before = await contentsOf(root);
    const agent = openAgent();
    agent.beginTurn("Swap");
    await agent.bash(
      "rm was-file; mkdir was-file; echo a > was-file/a; rm -r was-folder; echo b > was-folder",
    );
    await agent.undo();

    expect(await contentsOf(root)).toEqual(before);
  });
});

describe("ignored files", () => {
  beforeEach(async () => {
    await put(".gitignore", "node_modules/\n.env*\ndist/\nsecret/\n*.local\n");
    await put(".env", "KEY=old\n");
    await put("apps/web/.env.local", "WEB=old\n");
    await put("secret/settings.local", "only ignored files in here\n");
    await put("node_modules/pkg/index.js", "x");
    await put("node_modules/pkg/.env", "not ours");
    await put("dist/app.js", "built");
    await commitAll();
    await chmod(inRoot(".env"), 0o600);
  });

  test("precious ones come back even when bash changed them", async () => {
    const before = await contentsOf(root);
    const agent = openAgent();
    agent.beginTurn("Break the settings");
    await agent.bash(
      "rm .env; echo WEB=new > apps/web/.env.local; echo x >> secret/settings.local; echo made > .env.test",
    );
    const result = undone(await agent.undo());

    expect(await contentsOf(root)).toEqual(before);
    expect((await stat(inRoot(".env"))).mode & 0o777).toBe(0o600);
    expect(result.deleted).toEqual([".env.test"]);
    expect(result.restored).toEqual([
      ".env",
      "apps/web/.env.local",
      "secret/settings.local",
    ]);
  });

  // The sandbox marks secrets before a command runs (ADR-0017).
  test.skipIf(process.platform !== "darwin")(
    "newcode's mark on them isn't a change, and stays",
    async () => {
      const marked = async (file: string) =>
        ((await stat(inRoot(file))).mode & SECRET_MARK) !== 0;
      const agent = openAgent({
        sandbox: createSandbox({
          workspace: root,
          enabled: true,
          cacheDir: path.join(sandbox, "cache"),
          home: path.join(sandbox, "home"),
          tempDirs: [],
        }),
      });
      agent.beginTurn("Write a note");
      await agent.bash("echo note > note.txt");
      expect(await marked(".env")).toBe(true);
      expect(undone(await agent.undo())).toMatchObject({
        restored: [],
        deleted: ["note.txt"],
      });

      agent.beginTurn("Overwrite the settings");
      await agent.bash("echo KEY=new > .env; echo more > notes.txt");
      expect(undone(await agent.undo()).restored).toEqual([".env"]);
      expect(await readFile(inRoot(".env"), "utf8")).toBe("KEY=old\n");
      expect(await marked(".env")).toBe(true);
      expect((await stat(inRoot(".env"))).mode & 0o777).toBe(0o600);
    },
  );

  test("the mark goes with the content, not with the name", async () => {
    const isMarked = async (file: string) =>
      ((await stat(inRoot(file))).mode & SECRET_MARK) !== 0;
    await writeFile(inRoot("renamed.txt"), "KEY=old\n");
    await chmod(inRoot("renamed.txt"), 0o600 | SECRET_MARK);
    await writeFile(inRoot("plain.txt"), "plain\n");
    const agent = openAgent();

    agent.beginTurn("Clean up");
    await agent.bash("rm renamed.txt");
    expect(undone(await agent.undo()).restored).toEqual(["renamed.txt"]);
    expect(await readFile(inRoot("renamed.txt"), "utf8")).toBe("KEY=old\n");
    expect(await isMarked("renamed.txt")).toBe(true);

    agent.beginTurn("Put it in another's place");
    await agent.bash("mv renamed.txt plain.txt");
    expect(await isMarked("plain.txt")).toBe(true);
    await agent.undo();
    expect(await readFile(inRoot("plain.txt"), "utf8")).toBe("plain\n");
    expect(await isMarked("plain.txt")).toBe(false);
    expect(await isMarked("renamed.txt")).toBe(true);
  });

  test("any file that a file tool names comes back", async () => {
    const agent = openAgent();
    agent.beginTurn("Patch the build");
    await agent.write("dist/new.js", "new");
    await agent.write("dist/app.js", "patched");
    await agent.bash("echo more >> dist/new.js");
    const result = undone(await agent.undo());

    expect(result.restored).toEqual(["dist/app.js"]);
    expect(result.deleted).toEqual(["dist/new.js"]);
    expect(await readFile(inRoot("dist/app.js"), "utf8")).toBe("built");
    expect(await readdir(inRoot("dist"))).toEqual(["app.js"]);
  });

  // Without a list of what it doesn't hold, a snapshot would show every
  // ignored file as created by the agent, and undo would delete them all.
  test("stay when the agent stops ignoring them", async () => {
    const before = await contentsOf(root);
    const agent = openAgent();
    agent.beginTurn("Empty .gitignore");
    await agent.bash(": > .gitignore");
    const result = undone(await agent.undo());

    expect(result.deleted).toEqual([]);
    expect(result.restored).toEqual([".gitignore"]);
    expect(await contentsOf(root)).toEqual(before);
  });
});

describe("the user's repository", () => {
  test("is never written to", async () => {
    await put("a.ts", "a");
    await put("b.ts", "b");
    await commitAll();
    await put("a.ts", "staged");
    await git(root, "add", "a.ts");
    await put("b.ts", "not staged");
    // `git status` refreshes the index itself, so compare the raw files.
    const before = await contentsOf(inRoot(".git"));
    const agent = openAgent();
    agent.beginTurn("Edit");
    await agent.write("a.ts", "agent");
    await agent.bash("rm b.ts; echo c > c.ts");
    await agent.undo();

    expect(await contentsOf(inRoot(".git"))).toEqual(before);
    expect(await git(root, "status", "--porcelain")).toBe("M  a.ts\n M b.ts\n");
  });

  test("keeps the agent's commits, which are named", async () => {
    await put("a.ts", "a");
    await commitAll();
    const agent = openAgent();
    agent.beginTurn("Commit it");
    await agent.write("a.ts", "agent");
    await agent.bash(
      "git -c user.name=A -c user.email=a@example.invalid -c commit.gpgsign=false commit -qam 'Change a'",
    );
    const result = undone(await agent.undo());

    expect(result.commits).toHaveLength(1);
    expect(result.commits[0]).toEndWith(" Change a");
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("a");
    expect(await git(root, "log", "--format=%s")).toBe("Change a\nStart\n");
  });

  test("files that git stores differently come back as they were", async () => {
    await put(".gitattributes", "*.txt text eol=crlf\n*.id ident\n");
    await put("crlf.txt", "one\r\ntwo\r\n");
    await put("version.id", "$Id$\n");
    await age("crlf.txt");
    await age("version.id");
    await commitAll();
    const before = await contentsOf(root);
    const agent = openAgent();
    agent.beginTurn("Delete them");
    await agent.bash("rm crlf.txt version.id");
    await agent.undo();

    expect(await contentsOf(root)).toEqual(before);
  });

  test("files git was told not to watch are covered", async () => {
    await put("config.ts", "committed");
    await commitAll();
    await git(root, "update-index", "--skip-worktree", "config.ts");
    await put("config.ts", "only here");
    const agent = openAgent();
    agent.beginTurn("Overwrite it");
    await agent.bash("echo agent > config.ts");
    await agent.undo();

    expect(await readFile(inRoot("config.ts"), "utf8")).toBe("only here");
  });

  test("a tracked private file comes back private", async () => {
    await put("id.txt", "private");
    await chmod(inRoot("id.txt"), 0o600);
    await commitAll();
    const agent = openAgent();
    agent.beginTurn("Delete it");
    await agent.bash("rm id.txt");
    await agent.undo();

    expect((await stat(inRoot("id.txt"))).mode & 0o777).toBe(0o600);
  });

  test("nothing changes when borrowed contents are gone", async () => {
    await put("a.ts", "a");
    await put("b.ts", "b");
    await commitAll();
    const agent = openAgent();
    agent.beginTurn("Edit");
    await agent.bash("echo agent | tee a.ts b.ts");
    const oid = (await git(root, "rev-parse", "HEAD:a.ts")).trim();
    await rm(inRoot(`.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`), {
      force: true,
    });

    expect(agent.undo()).rejects.toThrow("nothing was changed");
    expect(await readFile(inRoot("b.ts"), "utf8")).toBe("agent\n");
  });
});

describe("repositories inside the workspace", () => {
  test("are covered, and their own files stay theirs", async () => {
    await put("a.ts", "a");
    await commitAll();
    await put("app/x.ts", "x");
    await put("app/.gitignore", ".env\n");
    await put("app/.env", "KEY=1\n");
    await commitAll(inRoot("app"));
    const before = await contentsOf(root);
    const agent = openAgent();
    agent.beginTurn("Edit both");
    await agent.bash("echo agent | tee a.ts app/x.ts app/new.ts app/.env");
    await agent.edit("app/x.ts", "agent", "agent again");
    agent.close();
    const result = undone(await openAgent().undo());

    expect(result.restored).toEqual(["a.ts", "app/.env", "app/x.ts"]);
    expect(result.deleted).toEqual(["app/new.ts"]);
    expect(await contentsOf(root)).toEqual(before);
    expect(await git(inRoot("app"), "status", "--porcelain")).toBe("");
  });

  test("one the agent added is named, not deleted", async () => {
    await put("a.ts", "a");
    await commitAll();
    const agent = openAgent();
    agent.beginTurn("Clone something");
    await agent.bash("git init -q cloned; echo x > cloned/x.ts");
    const result = undone(await agent.undo());

    expect(result.uncovered).toEqual(["cloned/"]);
    expect(await Bun.file(inRoot("cloned/x.ts")).exists()).toBe(true);
  });

  test("past the limit, undo says it may be missing something", async () => {
    await put("a.ts", "a");
    for (const name of ["one", "two"]) {
      await put(`${name}/x.ts`, "x");
      await commitAll(inRoot(name));
    }
    const agent = openAgent({ limits: { maxNestedRepos: 1 } });
    agent.beginTurn("Edit");
    await agent.bash("echo agent | tee a.ts one/x.ts two/x.ts");
    const result = undone(await agent.undo());

    expect(result.restored).toEqual(["a.ts", "one/x.ts"]);
    expect(result.incomplete).toBe(true);
  });
});

describe("limits", () => {
  test("files that are too big are named", async () => {
    await put("a.ts", "a");
    await put("big.bin", "x".repeat(2_000));
    await put("same.bin", "x".repeat(2_000));
    const agent = openAgent({ limits: { maxFileBytes: 1_000 } });
    agent.beginTurn("Edit");
    await agent.bash(
      "echo agent | tee a.ts big.bin; head -c 3000 /dev/zero > made.bin",
    );
    const result = undone(await agent.undo());

    expect(result.uncovered).toEqual(["big.bin", "made.bin"]);
    expect(result.restored).toEqual(["a.ts"]);
    expect(result.deleted).toEqual([]);
    expect(await Bun.file(inRoot("made.bin")).exists()).toBe(true);
  });

  test("a file the user made too big to record isn't overwritten", async () => {
    await put("a.ts", "a");
    const agent = openAgent({ limits: { maxFileBytes: 1_000 } });
    agent.beginTurn("Edit");
    await agent.write("a.ts", "agent");
    await put("a.ts", "user ".repeat(1_000));

    expect(await agent.undo()).toMatchObject({
      outcome: "changed-since",
      changed: ["a.ts"],
    });
  });

  test("a file that was too big before the agent shrank it is named", async () => {
    await put("a.ts", "small at first");
    const agent = openAgent({ limits: { maxFileBytes: 1_000 } });
    agent.beginTurn("Look");
    await agent.bash("cat a.ts");
    await put("a.ts", "user ".repeat(1_000));
    agent.beginTurn("Shrink it");
    await agent.bash("echo agent > a.ts");
    const result = undone(await agent.undo());

    expect(result.uncovered).toEqual(["a.ts"]);
    expect(result.restored).toEqual([]);
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("agent\n");
  });

  test("a big folder without git covers the files our tools name", async () => {
    for (let index = 0; index < 20; index += 1) {
      await put(`f${index}.ts`, `${index}`);
    }
    const agent = openAgent({ limits: { maxFiles: 10 } });
    agent.beginTurn("Edit");
    let noticesBeforeTheFirstChange: CheckpointNotice[] = [];
    await agent.record(
      "write_file",
      { path: "f1.ts", content: "" },
      async () => {
        noticesBeforeTheFirstChange = [...notices];
        await put("f1.ts", "agent");
      },
    );
    await agent.write("new.ts", "agent");
    await agent.bash("echo agent > f2.ts");
    const result = undone(await agent.undo());

    expect(noticesBeforeTheFirstChange).toEqual(["named-files-only"]);
    expect(notices).toEqual(["named-files-only"]);
    expect(result.restored).toEqual(["f1.ts"]);
    expect(result.deleted).toEqual(["new.ts"]);
    expect(result.incomplete).toBe(true);
    expect(await readFile(inRoot("f1.ts"), "utf8")).toBe("1");
    expect(await readFile(inRoot("f2.ts"), "utf8")).toBe("agent\n");
  });

  test("a big folder without git covers every file a patch names", async () => {
    for (let index = 0; index < 20; index += 1) {
      await put(`f${index}.ts`, `line ${index}\n`);
    }
    const agent = openAgent({ limits: { maxFiles: 10 } });
    agent.beginTurn("Patch");
    await agent.patch(
      ["f1.ts", "f2.ts", "f3.ts"],
      [
        "*** Begin Patch",
        "*** Update File: f1.ts",
        "-line 1",
        "+patched",
        "*** Delete File: f2.ts",
        "*** Update File: f3.ts",
        "*** Move to: moved/f3.ts",
        "-line 3",
        "+moved",
        "*** Add File: added.ts",
        "+new",
        "*** End Patch",
      ].join("\n"),
    );
    const result = undone(await agent.undo());

    expect(result.restored).toEqual(["f1.ts", "f2.ts", "f3.ts"]);
    expect(result.deleted).toEqual(["added.ts", "moved/f3.ts"]);
    expect(await readFile(inRoot("f1.ts"), "utf8")).toBe("line 1\n");
    expect(await readFile(inRoot("f3.ts"), "utf8")).toBe("line 3\n");
  });

  // The two snapshots then hold different things. Comparing them would show
  // the whole folder as deleted.
  test("a folder that grows past the limit mid-turn loses nothing", async () => {
    await put("a.ts", "a");
    await put("b.ts", "b");
    const agent = openAgent({ limits: { maxFiles: 10 } });
    agent.beginTurn("Generate");
    await agent.write("a.ts", "agent");
    await agent.bash("for i in $(seq 30); do echo $i > gen$i.ts; done");
    await agent.write("b.ts", "agent");
    const result = undone(await agent.undo());

    expect(result.restored).toEqual(["a.ts", "b.ts"]);
    expect(result.deleted).toEqual([]);
    expect(result.incomplete).toBe(true);
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("a");
    expect(await readFile(inRoot("b.ts"), "utf8")).toBe("b");
  });

  test("a turn can be undone for seven days", async () => {
    await put("a.ts", "a");
    const day = 24 * 60 * 60 * 1000;
    let time = Date.now() - 8 * day;
    const agent = openAgent({ now: () => time });
    agent.beginTurn("Old");
    await agent.write("a.ts", "old");
    time = Date.now();
    expect(await agent.undo()).toEqual({ outcome: "nothing-to-undo" });

    agent.beginTurn("New");
    await agent.write("a.ts", "new");
    await agent.cleanUp();
    expect(undone(await agent.undo()).prompt).toBe("New");
    const [workspace = ""] = await listFolders(dir);
    const [journal = ""] = await readdir(path.join(workspace, "sessions"));
    expect(
      await readFile(path.join(workspace, "sessions", journal), "utf8"),
    ).not.toContain("Old");
  });

  test("the disk limit drops the oldest sessions, then the oldest turns", async () => {
    const limits = { maxTotalBytes: 2_500_000, graceMs: 0 };
    async function turnOf(agent: ReturnType<typeof openAgent>, name: string) {
      agent.beginTurn(name);
      // Random, so it can't be compressed.
      await agent.bash("head -c 1000000 /dev/urandom > big.bin");
    }
    const older = openAgent({ sessionId: "older", limits });
    await turnOf(older, "Older");
    older.close();
    const agent = openAgent({ limits });
    for (const name of ["One", "Two", "Three", "Four"]) {
      await turnOf(agent, name);
    }
    expect(await sizeOf(dir)).toBeGreaterThan(4_000_000);

    await agent.cleanUp();

    expect(await sizeOf(dir)).toBeLessThan(limits.maxTotalBytes);
    expect(await openAgent({ sessionId: "older" }).undo()).toEqual({
      outcome: "nothing-to-undo",
    });
    expect(undone(await agent.undo()).prompt).toBe("Four");
  });

  test("the latest turn stays, whatever the disk limit", async () => {
    await put("a.ts", "a");
    const agent = openAgent({ limits: { maxTotalBytes: 1, graceMs: 0 } });
    for (const name of ["One", "Two"]) {
      agent.beginTurn(name);
      await agent.write("a.ts", name);
    }
    await agent.cleanUp();

    expect(undone(await agent.undo()).prompt).toBe("Two");
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("One");
    expect(await agent.undo()).toEqual({ outcome: "nothing-to-undo" });
  });

  test("cleaning up spares what another open session still needs", async () => {
    await put("a.ts", "a");
    const limits = { graceMs: 0 };
    const other = openAgent({ sessionId: "other", limits });
    other.beginTurn("Edit");
    await other.write("a.ts", "other");
    // Held by the other session's index, and by no turn yet.
    await put("b.ts", "b");
    await age("b.ts");
    await other.bash("true");
    await openAgent({ limits }).cleanUp();
    await other.bash("rm b.ts");
    await other.undo();

    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("a");
    expect(await readFile(inRoot("b.ts"), "utf8")).toBe("b");
  });
});

test("the store is readable by its owner only", async () => {
  await mkdir(dir, { recursive: true, mode: 0o755 });
  await put(".env", "KEY=1\n");
  const agent = openAgent();
  agent.beginTurn("Edit");
  await agent.write(".env", "KEY=2\n");

  expect((await stat(dir)).mode & 0o777).toBe(0o700);
});

test("a chmod by the user stays, and doesn't count as a conflict", async () => {
  await put("a.ts", "a");
  const agent = openAgent();
  agent.beginTurn("Edit");
  await agent.write("a.ts", "agent");
  await chmod(inRoot("a.ts"), 0o600);
  await agent.undo();

  expect(await readFile(inRoot("a.ts"), "utf8")).toBe("a");
  expect((await stat(inRoot("a.ts"))).mode & 0o777).toBe(0o600);
});

test("a file the agent made read-only comes back", async () => {
  await put("a.ts", "a");
  const agent = openAgent();
  agent.beginTurn("Lock it");
  await agent.bash("echo agent > a.ts; chmod 444 a.ts");
  await agent.undo();

  expect(await readFile(inRoot("a.ts"), "utf8")).toBe("a");
  expect((await stat(inRoot("a.ts"))).mode & 0o777).toBe(0o644);
});

test("never writes through a folder that became a link", async () => {
  await put("src/a.ts", "a");
  const outside = path.join(sandbox, "outside");
  await mkdir(outside);
  const agent = openAgent();
  agent.beginTurn("Delete it");
  await agent.bash("rm src/a.ts");
  await rm(inRoot("src"), { recursive: true, force: true });
  await symlink(outside, inRoot("src"));
  const result = undone(await agent.undo());

  expect(result.failed).toEqual(["src/a.ts"]);
  expect(await readdir(outside)).toEqual([]);
});

test("a file that can't be written doesn't stop the others", async () => {
  await put("a.ts", "a");
  await put("locked/b.ts", "b");
  const agent = openAgent();
  agent.beginTurn("Edit");
  await agent.bash("echo agent > a.ts; rm locked/b.ts; echo c > locked/c.ts");
  await chmod(inRoot("locked"), 0o500);
  const result = undone(await agent.undo());
  await chmod(inRoot("locked"), 0o700);

  expect(result.restored).toEqual(["a.ts"]);
  expect(result.failed).toEqual(["locked/b.ts", "locked/c.ts"]);
});

test("waits for a tool that is still running", async () => {
  await put("a.ts", "a");
  const agent = openAgent();
  agent.beginTurn("Slow");
  const running = agent.bash("sleep 0.3; echo agent > a.ts");
  const result = undone(await agent.undo());
  await running;

  expect(result.restored).toEqual(["a.ts"]);
  expect(await readFile(inRoot("a.ts"), "utf8")).toBe("a");
});

test("a tool that fails is recorded, and its error comes back", async () => {
  await put("a.ts", "a");
  const agent = openAgent();
  agent.beginTurn("Fail");
  const failing = agent.record("bash", { command: "" }, async () => {
    await put("a.ts", "half done");
    throw new Error("boom");
  });

  await expect(failing).rejects.toThrow("boom");
  await agent.undo();
  expect(await readFile(inRoot("a.ts"), "utf8")).toBe("a");
});

test("a tool runs when its snapshot fails, and undo says so", async () => {
  await put("a.ts", "a");
  await put("b.ts", "b");
  const agent = openAgent();
  agent.beginTurn("Edit");
  await agent.write("a.ts", "agent");
  await rename(dir, `${dir}-moved`);
  await writeFile(dir, "in the way");
  await agent.write("b.ts", "agent");
  expect(await readFile(inRoot("b.ts"), "utf8")).toBe("agent");
  expect(notices).toEqual(["snapshot-failed"]);
  await rm(dir);
  await rename(`${dir}-moved`, dir);

  const result = undone(await agent.undo());
  expect(result.restored).toEqual(["a.ts"]);
  expect(result.incomplete).toBe(true);
});

test("a process that ends in the middle of a tool is remembered", async () => {
  await put("a.ts", "a");
  const agent = openAgent();
  agent.beginTurn("Edit");
  await agent.write("a.ts", "agent");
  let reopened: ReturnType<typeof openAgent> | undefined;
  await agent.record("bash", { command: "" }, async () => {
    // What a restart would read from the disk at this point.
    reopened = openAgent();
  });

  expect(reopened && undone(await reopened.undo()).incomplete).toBe(true);
});

test("the next message says once what was undone", async () => {
  await put("a.ts", "a");
  await put("b.ts", "b");
  const agent = openAgent();
  agent.beginTurn("Edit");
  await agent.bash("echo agent | tee a.ts b.ts c.ts");
  await put("b.ts", "user");
  expect(agent.takeNote()).toBeNull();
  await agent.undo({ confirmed: true });
  agent.close();

  const restarted = openAgent();
  expect(restarted.takeNote()).toEqual({
    turns: { prompts: ["Edit"], total: 1 },
    restored: { paths: ["a.ts"], total: 1 },
    deleted: { paths: ["c.ts"], total: 1 },
    kept: { paths: ["b.ts"], total: 1 },
  });
  expect(restarted.takeNote()).toBeNull();
});

describe("a turn whose message was never sent", () => {
  test("is undone without telling the model, which never heard of it", async () => {
    await put("a.ts", "a");
    const agent = openAgent();
    agent.beginTurn("Hello", "m1");
    agent.beginTurn("/tidy now", "m2");
    await agent.write("a.ts", "tidied");
    agent.markUnsent("m1");
    await agent.undo();

    expect(await Bun.file(inRoot("a.ts")).text()).toBe("a");
    expect(agent.takeNote()).toBeNull();
  });

  test("gives back the note that went with its message, for the next one", async () => {
    await put("a.ts", "a");
    await put("b.ts", "b");
    const agent = openAgent();
    agent.beginTurn("Change a", "m1");
    await agent.write("a.ts", "agent");
    agent.beginTurn("Change b", "m2");
    await agent.write("b.ts", "agent");
    await agent.undo();
    agent.beginTurn("Go on", "m3");
    expect(agent.takeNote()?.restored.paths).toEqual(["b.ts"]);
    agent.markUnsent("m2");
    await agent.undo();
    agent.close();

    const restarted = openAgent();
    restarted.beginTurn("Go on", "m4");
    expect(restarted.takeNote()).toMatchObject({
      turns: { prompts: ["Change a", "Change b"] },
      restored: { paths: ["a.ts", "b.ts"] },
    });
    // Sent this time.
    restarted.beginTurn("And then", "m5");
    restarted.markUnsent("m4");
    expect(restarted.takeNote()).toBeNull();
    await restarted.listTurns();
  });

  test("says which message it came after, also after a restart", async () => {
    const agent = openAgent();
    agent.beginTurn("Hello", "m1");
    await agent.write("a.ts", "agent");
    agent.beginTurn("/tidy now", "m2");
    await agent.write("a.ts", "tidied");
    agent.markUnsent("m1");
    await agent.listTurns();
    agent.close();

    const turns = await openAgent().listTurns();
    expect(turns.map(({ unsent }) => unsent)).toEqual([null, { after: "m1" }]);
  });
});

test("the state from before an undo is kept, so it can be reversed", async () => {
  await put("a.ts", "a");
  const agent = openAgent();
  agent.beginTurn("Edit");
  await agent.write("a.ts", "agent");
  await agent.undo();
  await agent.cleanUp();

  const [workspace = ""] = await listFolders(dir);
  const [journal = ""] = await readdir(path.join(workspace, "sessions"));
  const { turns } = JSON.parse(
    await readFile(path.join(workspace, "sessions", journal), "utf8"),
  );
  const [change] = turns[0].undo.changes;
  expect(change.path).toBe("a.ts");
  const [repo = ""] = await listFolders(path.join(workspace, "repos"));
  expect(await git(repo, "cat-file", "blob", change.before.oid)).toBe("agent");
  expect(await git(repo, "cat-file", "blob", change.after.oid)).toBe("a");
});

async function listFolders(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => path.join(folder, name));
}

async function sizeOf(folder: string): Promise<number> {
  let size = 0;
  for (const name of await readdir(folder, { recursive: true })) {
    size += (await lstat(path.join(folder, name))).size;
  }
  return size;
}

function redone(result: RedoResult) {
  if (result.outcome !== "redone") {
    throw new Error(`Expected a redo, got ${JSON.stringify(result)}`);
  }
  return result;
}

describe.each(KINDS)("redo in %s", (kind) => {
  async function start() {
    if (kind === "a git repository") {
      await commitAll();
    } else if (kind === "a repository with no commit") {
      await git(root, "init", "--quiet");
    }
  }

  test("puts back what an undo took, byte for byte", async () => {
    await put("src/edited.ts", "const a = 1;\n");
    await put("src/deleted.ts", "gone\n");
    await put("run.sh", "#!/bin/sh\n");
    await chmod(inRoot("run.sh"), 0o755);
    await start();
    const agent = openAgent();
    agent.beginTurn("Change a lot", "m1");
    await agent.edit("src/edited.ts", "const a = 1;", "const a = 2;");
    await agent.remove("src/deleted.ts");
    await agent.write("new/deep/file.ts", "made by a tool");
    await agent.bash("chmod 644 run.sh; echo more >> run.sh");
    const left = await contentsOf(root);
    await agent.undo();

    const result = redone(await agent.redo());

    expect(await contentsOf(root)).toEqual(left);
    expect(result.prompt).toBe("Change a lot");
    expect(result.turns).toBe(1);
    expect(result.restored).toEqual([
      "new/deep/file.ts",
      "run.sh",
      "src/edited.ts",
    ]);
    expect(result.deleted).toEqual(["src/deleted.ts"]);
    expect(result.incomplete).toBe(false);
    expect(await agent.redo()).toEqual({ outcome: "nothing-to-redo" });
    // And it can be undone again.
    await agent.undo();
    expect(await readFile(inRoot("src/edited.ts"), "utf8")).toBe(
      "const a = 1;\n",
    );
  });
});

describe("redo", () => {
  test("leaves what the user changed since the undo, and asks first", async () => {
    await put("a.ts", "a");
    await put("b.ts", "b");
    const agent = openAgent();
    agent.beginTurn("Edit", "m1");
    await agent.bash("echo agent | tee a.ts b.ts");
    await agent.undo();
    await put("b.ts", "user");

    expect(await agent.redo()).toEqual({
      outcome: "changed-since",
      prompt: "Edit",
      turns: 1,
      changed: ["b.ts"],
      undoable: 1,
    });
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("a");

    const result = redone(await agent.redo({ confirmed: true }));
    expect(result.restored).toEqual(["a.ts"]);
    expect(result.kept).toEqual(["b.ts"]);
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("agent\n");
    expect(await readFile(inRoot("b.ts"), "utf8")).toBe("user");
  });

  test("goes back through undos in the order they were made", async () => {
    await put("a.ts", "0");
    const agent = openAgent();
    agent.beginTurn("First", "m1");
    await agent.write("a.ts", "1");
    agent.beginTurn("Second", "m2");
    await agent.write("a.ts", "2");
    await agent.undo();
    await agent.undo();
    agent.close();

    const restarted = openAgent();
    expect(redone(await restarted.redo()).prompt).toBe("First");
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("1");
    expect(redone(await restarted.redo()).prompt).toBe("Second");
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("2");
  });

  test("ends with the next message", async () => {
    await put("a.ts", "0");
    const agent = openAgent();
    agent.beginTurn("Edit", "m1");
    await agent.write("a.ts", "1");
    await agent.undo();
    agent.beginTurn("Something else", "m2");

    expect(await agent.redo()).toEqual({ outcome: "nothing-to-redo" });
  });

  test("an undo and its redo leave nothing to tell the model", async () => {
    await put("a.ts", "a");
    await put("b.ts", "b");
    const agent = openAgent();
    agent.beginTurn("First", "m1");
    await agent.write("a.ts", "first");
    agent.beginTurn("Second", "m2");
    await agent.write("b.ts", "second");
    await agent.undo();
    await agent.undo();
    await agent.redo();

    expect(agent.takeNote()).toEqual({
      turns: { prompts: ["Second"], total: 1 },
      restored: { paths: ["b.ts"], total: 1 },
      deleted: { paths: [], total: 0 },
      kept: { paths: [], total: 0 },
    });
    await agent.redo();
    expect(agent.takeNote()).toBeNull();
  });
});

describe("revert to a message", () => {
  test("undoes the turn it started and every later one, in one step", async () => {
    await put("a.ts", "0");
    await put("b.ts", "b");
    const agent = openAgent();
    agent.beginTurn("Before", "m0");
    await agent.write("before.ts", "stays");
    agent.beginTurn("First", "m1");
    await agent.write("a.ts", "1");
    agent.beginTurn("Second", "m2");
    await agent.write("a.ts", "2");
    await agent.remove("b.ts");

    const result = undone(await agent.undo({ messageIds: ["m1", "m2"] }));

    expect(result.turns).toBe(2);
    expect(result.prompt).toBe("First");
    expect(result.restored).toEqual(["a.ts", "b.ts"]);
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("0");
    expect(await readFile(inRoot("b.ts"), "utf8")).toBe("b");
    expect(await readFile(inRoot("before.ts"), "utf8")).toBe("stays");

    expect(redone(await agent.redo()).turns).toBe(2);
    expect(await readFile(inRoot("a.ts"), "utf8")).toBe("2");
    expect(await Bun.file(inRoot("b.ts")).exists()).toBe(false);
  });

  test("asks before changing anything, when a file changed since", async () => {
    await put("a.ts", "0");
    const agent = openAgent();
    agent.beginTurn("First", "m1");
    await agent.write("a.ts", "1");
    agent.beginTurn("Second", "m2");
    await agent.write("b.ts", "2");
    await put("a.ts", "user");

    expect(await agent.undo({ messageIds: ["m1", "m2"] })).toEqual({
      outcome: "changed-since",
      prompt: "First",
      turns: 2,
      changed: ["a.ts"],
      undoable: 1,
    });
    expect(await readFile(inRoot("b.ts"), "utf8")).toBe("2");
  });

  test("the next message names its turns and files, once", async () => {
    await put("a.ts", "0");
    const agent = openAgent();
    agent.beginTurn("Before", "m0");
    await agent.write("before.ts", "stays");
    agent.beginTurn("First", "m1");
    await agent.write("a.ts", "1");
    agent.beginTurn("Only looks", "m2");
    await agent.bash("cat a.ts");
    agent.beginTurn("Second", "m3");
    await agent.write("b.ts", "2");
    await agent.undo({ messageIds: ["m1", "m2", "m3"] });
    agent.close();

    const restarted = openAgent();
    expect(restarted.takeNote()).toEqual({
      turns: { prompts: ["First", "Second"], total: 2 },
      restored: { paths: ["a.ts"], total: 1 },
      deleted: { paths: ["b.ts"], total: 1 },
      kept: { paths: [], total: 0 },
    });
    expect(restarted.takeNote()).toBeNull();
  });

  test("a long message is named up to a whole word, with an ellipsis", async () => {
    const agent = openAgent();
    agent.beginTurn(
      "In list.md, add the line '- milk' at the end. Use edit_file. Change nothing else, and reply with one word.\nMore",
      "m1",
    );
    await agent.write("a.ts", "1");
    agent.beginTurn("Short and whole", "m2");
    await agent.write("b.ts", "2");
    await agent.undo({ messageIds: ["m1", "m2"] });

    expect(agent.takeNote()?.turns?.prompts).toEqual([
      "In list.md, add the line '- milk' at the end. Use edit_file. Change nothing…",
      "Short and whole",
    ]);
  });

  test("one cut short can still be redone", async () => {
    await put("a.ts", "a");
    await commitAll();
    const agent = openAgent();
    agent.beginTurn("First", "m1");
    await agent.bash("echo agent > a.ts");
    agent.beginTurn("Second", "m2");
    await agent.write("b.ts", "2");
    // What the first turn needs is gone, so the revert stops there.
    const oid = (await git(root, "rev-parse", "HEAD:a.ts")).trim();
    await rm(inRoot(`.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`));

    await expect(agent.undo({ messageIds: ["m1", "m2"] })).rejects.toThrow(
      "nothing was changed",
    );
    expect(await Bun.file(inRoot("b.ts")).exists()).toBe(false);

    expect(redone(await agent.redo()).prompt).toBe("Second");
    expect(await readFile(inRoot("b.ts"), "utf8")).toBe("2");
  });

  test("lists the turns, and which are undone", async () => {
    await put("a.ts", "0");
    const agent = openAgent();
    agent.beginTurn("First", "m1");
    await agent.write("a.ts", "1");
    agent.beginTurn("Looks", "m2");
    await agent.bash("cat a.ts");
    agent.beginTurn("Second", "m3");
    await agent.write("b.ts", "2");
    await agent.undo();

    expect(
      (await agent.listTurns()).map(({ messageId, files, undone }) => ({
        messageId,
        files,
        undone,
      })),
    ).toEqual([
      { messageId: "m1", files: ["a.ts"], undone: false },
      { messageId: "m3", files: ["b.ts"], undone: true },
    ]);
  });
});

describe("diff", () => {
  test("shows what a turn changed, file by file", async () => {
    await put("edited.ts", "one\ntwo\nthree\n");
    await put("deleted.ts", "gone\n");
    await put("image.bin", new Uint8Array([0, 1, 2, 0]));
    await commitAll();
    const agent = openAgent();
    agent.beginTurn("Change", "m1");
    await agent.edit("edited.ts", "two", "TWO");
    await agent.remove("deleted.ts");
    await agent.write("added.ts", "new\n");
    await agent.bash(
      "printf '\\000\\003' > image.bin; echo x > same.ts; rm same.ts",
    );

    const diff = await agent.diff();

    expect(diff?.prompt).toBe("Change");
    expect(diff?.undone).toBe(false);
    expect(diff?.files.map(({ path, status }) => [path, status])).toEqual([
      ["added.ts", "added"],
      ["deleted.ts", "deleted"],
      ["edited.ts", "modified"],
      ["image.bin", "modified"],
    ]);
    const [added, deleted, edited, image] = diff?.files ?? [];
    expect(edited?.patch).toBe(
      [
        "--- a/edited.ts",
        "+++ b/edited.ts",
        "@@ -1,3 +1,3 @@",
        " one",
        "-two",
        "+TWO",
        " three",
        "",
      ].join("\n"),
    );
    expect(added?.patch).toBe(
      ["--- /dev/null", "+++ b/added.ts", "@@ -0,0 +1 @@", "+new", ""].join(
        "\n",
      ),
    );
    expect(deleted?.patch).toContain("+++ /dev/null\n@@ -1 +0,0 @@\n-gone");
    expect(image?.patch).toBeNull();
  });

  test("of a message's turn, or nothing when there is none", async () => {
    const agent = openAgent();
    expect(await agent.diff()).toBeNull();
    agent.beginTurn("First", "m1");
    await agent.write("a.ts", "1\n");
    agent.beginTurn("Second", "m2");
    await agent.write("b.ts", "2\n");
    await agent.undo();

    expect((await agent.diff())?.prompt).toBe("First");
    const second = await agent.diff({ messageId: "m2" });
    expect(second?.undone).toBe(true);
    expect(second?.files.map(({ path }) => path)).toEqual(["b.ts"]);
    expect(await agent.diff({ messageId: "unknown" })).toBeNull();
  });
});

test("a project folder that is deleted meanwhile costs only its record", async () => {
  const checkpoints = openAgent();
  await rm(root, { recursive: true });
  // Nothing may fail beside this: an error that nobody catches ends the test.
  checkpoints.beginTurn("Go");
  const result = await checkpoints.record("bash", { command: "ls" }, () =>
    Promise.resolve("ran"),
  );
  await Bun.sleep(100);

  expect(result).toBe("ran");
  expect(notices).toContain("snapshot-failed");
});

describe("a file that the system refuses to look at", () => {
  test("a name that is too long doesn't cost the turn its undo", async () => {
    const agent = openAgent();
    agent.beginTurn("Go");
    await agent.write("a.ts", "new");
    const tooLong = `${"x".repeat(300)}.ts`;
    await expect(agent.write(tooLong, "x")).rejects.toThrow("ENAMETOOLONG");
    await agent.write("b.ts", "new");

    await agent.undo();

    expect(await readdir(root)).toEqual([]);
    expect(notices).toEqual([]);
  });

  test("a folder that can't be entered doesn't cost the turn its undo", async () => {
    await put("closed/in.ts", "old");
    const agent = openAgent();
    agent.beginTurn("Go");
    await agent.write("a.ts", "new");
    await chmod(inRoot("closed"), 0o000);
    try {
      await expect(agent.remove("closed/in.ts")).rejects.toThrow();
      await agent.write("b.ts", "new");
      await agent.undo();
    } finally {
      await chmod(inRoot("closed"), 0o700);
    }

    expect(await readdir(root)).toEqual(["closed"]);
    expect(await readFile(inRoot("closed/in.ts"), "utf8")).toBe("old");
  });
});

describe("somebody else works in the folder at the same time", () => {
  test("what they save during a file tool isn't the agent's", async () => {
    await put("mine.ts", "old");
    await put("theirs.ts", "old");
    const agent = openAgent();
    agent.beginTurn("Go");
    await agent.record(
      "write_file",
      { path: "mine.ts", content: "new" },
      async () => {
        await put("mine.ts", "new");
        await put("theirs.ts", "saved by them");
        await put("their-new.ts", "saved by them");
      },
    );

    const { restored, deleted } = undone(await agent.undo());

    expect({ restored, deleted }).toEqual({
      restored: ["mine.ts"],
      deleted: [],
    });
    expect(await readFile(inRoot("theirs.ts"), "utf8")).toBe("saved by them");
    expect(existsSync(inRoot("their-new.ts"))).toBe(true);
  });

  test("a file named in other letters is still the agent's", async () => {
    await put("Readme.md", "old");
    const agent = openAgent();
    agent.beginTurn("Go");
    // Where the disk doesn't tell them apart, as on macOS, it is the same file.
    await agent.record(
      "write_file",
      { path: "README.md", content: "new" },
      () => put("Readme.md", "new"),
    );

    await agent.undo();

    expect(await readFile(inRoot("Readme.md"), "utf8")).toBe("old");
  });

  test("files that come and go cost no call its record", async () => {
    const agent = openAgent();
    agent.beginTurn("Go");
    const build = Bun.spawn(
      [
        "bash",
        "-c",
        "while :; do for i in 1 2 3 4 5 6 7 8; do echo x > out$i.tmp; done; rm -f out*.tmp; done",
      ],
      { cwd: root },
    );
    try {
      for (let i = 0; i < 40; i++) {
        await agent.write(`a${i}.ts`, "new");
      }
    } finally {
      build.kill();
      await build.exited;
    }

    expect(notices).toEqual([]);
  }, 60_000);
});
