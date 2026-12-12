import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTask, loadTasks } from "./task";
import { writeTree } from "./test-helpers";

const validConfig = {
  id: "demo",
  title: "Demo task",
  prompt: "Do the thing.",
  mode: "build",
  testCommand: ["bun", "test"],
};

async function taskDir(
  config: unknown,
  extraFiles: Record<string, string> = { "fixture/README.md": "demo\n" },
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "newcode-eval-task-"));
  const dir = join(root, "demo");
  await writeTree({ "task.json": JSON.stringify(config), ...extraFiles }, dir);
  return dir;
}

describe("loadTask", () => {
  test("loads a valid task and fills in defaults", async () => {
    const dir = await taskDir(validConfig);

    const loaded = await loadTask(dir);

    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value).toMatchObject({
      id: "demo",
      mode: "build",
      targets: [],
      timeoutMs: 600_000,
      maxRequests: 40,
      testTimeoutMs: 120_000,
      fixtureDir: join(dir, "fixture"),
      checksDir: null,
      solutionDir: null,
    });
  });

  test("reads a lone prompt as one turn, and a list as it is", async () => {
    const { prompt, ...rest } = validConfig;
    const single = await loadTask(await taskDir(validConfig));
    const several = await loadTask(
      await taskDir({ ...rest, turns: ["First.", "Then this."] }),
    );

    expect(single.ok && single.value.turns).toEqual([prompt]);
    expect(several.ok && several.value.turns).toEqual(["First.", "Then this."]);
  });

  test("rejects a task with both a prompt and turns", async () => {
    const dir = await taskDir({ ...validConfig, turns: ["Again."] });

    expect((await loadTask(dir)).ok).toBe(false);
  });

  test("finds the optional checks and solution directories", async () => {
    const dir = await taskDir(validConfig, {
      "fixture/README.md": "demo\n",
      "checks/a.test.ts": "",
      "solution/README.md": "solved\n",
    });

    const loaded = await loadTask(dir);

    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.checksDir).toBe(join(dir, "checks"));
    expect(loaded.value.solutionDir).toBe(join(dir, "solution"));
  });

  test("rejects a config that fails the schema", async () => {
    const dir = await taskDir({ ...validConfig, mode: "yolo", prompt: "" });

    const loaded = await loadTask(dir);

    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.error).toContain("task.json");
    expect(loaded.error).toContain("mode");
    expect(loaded.error).toContain("prompt");
  });

  test("rejects unknown keys", async () => {
    const dir = await taskDir({ ...validConfig, promt: "typo" });

    const loaded = await loadTask(dir);

    expect(loaded.ok).toBe(false);
  });

  test("rejects an id that does not match the directory", async () => {
    const dir = await taskDir({ ...validConfig, id: "other" });

    const loaded = await loadTask(dir);

    expect(loaded).toEqual({
      ok: false,
      error: `${join(dir, "task.json")}: id "other" must match its directory name "demo"`,
    });
  });

  test("rejects a task without a fixture", async () => {
    const dir = await taskDir(validConfig, {});

    const loaded = await loadTask(dir);

    expect(loaded).toEqual({
      ok: false,
      error: `${dir}: missing fixture/ directory`,
    });
  });

  test("rejects invalid JSON", async () => {
    const root = await mkdtemp(join(tmpdir(), "newcode-eval-task-"));
    const dir = join(root, "demo");
    await writeTree({ "task.json": "{ not json", "fixture/a": "" }, dir);

    const loaded = await loadTask(dir);

    expect(loaded.ok).toBe(false);
  });
});

describe("loadTasks", () => {
  test("reports every invalid task, not just the first", async () => {
    const root = await writeTree({
      "good/task.json": JSON.stringify({ ...validConfig, id: "good" }),
      "good/fixture/a": "",
      "bad-one/task.json": "{}",
      "bad-two/task.json": "{}",
    });

    const loaded = await loadTasks(root);

    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.error).toHaveLength(2);
  });
});
