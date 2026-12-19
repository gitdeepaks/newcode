import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutGitEnv } from "@newcode/shared";
import { createDecoyRepo } from "@newcode/shared/testing";
import { loadTasks } from "./task";
import { prepareWorkdir, removeWorkdir } from "./workdir";

let decoy: Awaited<ReturnType<typeof createDecoyRepo>>;

beforeEach(async () => {
  decoy = await createDecoyRepo();
});
afterEach(() => decoy.remove());

/** Prepares a work dir and prints what its own repo tracks. */
const PREPARE = `
import { loadTasks } from "./task";
import { prepareWorkdir, removeWorkdir } from "./workdir";
import { withoutGitEnv } from "@newcode/shared";

const tasks = await loadTasks();
if (!tasks.ok) throw new Error("tasks didn't load");
const task = tasks.value.find(({ id }) => id === "whitespace-edit");
if (task === undefined) throw new Error("no such task");
const dir = await prepareWorkdir(task);
const { stdout } = Bun.spawnSync(["git", "ls-files"], {
  cwd: dir,
  env: withoutGitEnv(),
});
console.log(stdout.toString());
await removeWorkdir(dir);
`;

// The variables are set on a child process, not here: a Bun process passes on
// the environment it started with. `git commit -a` gives a hook the index;
// a hook in a linked worktree gets GIT_DIR too.
test.each([
  { variables: ["GIT_INDEX_FILE"] as const },
  { variables: ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"] as const },
])("a hook's $variables don't reach the work dir's git", async (example) => {
  const before = await decoy.state();
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of example.variables) {
    env[name] = decoy.hookEnv[name];
  }

  const proc = Bun.spawn([process.execPath, "-e", PREPARE], {
    cwd: import.meta.dirname,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  expect(await decoy.state()).toEqual(before);
  expect(stderr).toBe("");
  expect(stdout.trim().split("\n")).toEqual([
    "package.json",
    "src/device-config.ts",
    "test/device-config.test.ts",
  ]);
});

// The prompt names the work dir and the file tools accept only its real path,
// so a linked temp dir, as on macOS, had the agent's absolute paths refused.
// The CLI starts from `process.cwd()`, which is always the real path.
test("the work dir is given by its real path", async () => {
  const loaded = await loadTasks();
  const task = loaded.ok ? loaded.value[0] : undefined;
  if (task === undefined) {
    throw new Error("no tasks loaded");
  }
  const savedTmpdir = process.env.TMPDIR;
  const parent = await mkdtemp(join(tmpdir(), "newcode-eval-test-"));
  await symlink(".", join(parent, "link"));
  process.env.TMPDIR = join(parent, "link");

  try {
    const workDir = await prepareWorkdir(task);

    expect(workDir).toBe(await realpath(workDir));
    expect(workDir).toStartWith(await realpath(parent));
    await removeWorkdir(workDir);
  } finally {
    if (savedTmpdir === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = savedTmpdir;
    }
    await rm(parent, { recursive: true, force: true });
  }
});

// With `commit.gpgsign` in the user's config and no key loaded, the agent's
// own commits failed, and so did the task.
test("the agent's commits aren't signed, and are by nobody real", async () => {
  const tasks = await loadTasks();
  const task = tasks.ok ? tasks.value[0] : undefined;
  if (task === undefined) {
    throw new Error("no tasks");
  }
  const dir = await prepareWorkdir(task);
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", ...args], {
      cwd: dir,
      env: {
        ...withoutGitEnv(),
        GIT_CONFIG_COUNT: "0",
        GIT_CONFIG_GLOBAL: join(dir, "user-config"),
      },
    });
  try {
    await Bun.write(
      join(dir, "user-config"),
      "[commit]\n\tgpgsign = true\n[user]\n\tname = User\n\temail = user@example.com\n[gpg]\n\tprogram = false\n",
    );
    expect(
      git("commit", "--allow-empty", "-q", "-m", "x").stderr.toString(),
    ).toBe("");
    expect(git("log", "-1", "--format=%an <%ae>").stdout.toString()).toBe(
      "newcode-eval <eval@newcode.invalid>\n",
    );
  } finally {
    await removeWorkdir(dir);
  }
});
