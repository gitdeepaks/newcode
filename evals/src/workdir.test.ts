import { afterEach, beforeEach, expect, test } from "bun:test";
import { createDecoyRepo } from "@newcode/shared/testing";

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
