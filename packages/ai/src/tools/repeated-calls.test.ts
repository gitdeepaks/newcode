import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  CHECKPOINT_LIMITS,
  type Checkpoints,
  openCheckpoints,
} from "../checkpoints/checkpoints";
import { createFileReads } from "../edits/file-reads";
import { createPermissions } from "../permissions/permissions";
import { createBackgroundCommands } from "./background-commands";
import type { AskUser } from "./question";
import { modelOutputOf } from "./registry";
import { createRepeatedCalls } from "./repeated-calls";
import { createGuardedRunTool } from "./run-tool";
import type { RunTask } from "./task";

// On a real folder, with a real `/undo` record: it says whether files changed.
let base: string;
let workspace: string;
let checkpoints: Checkpoints;

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "newcode-repeat-")));
  workspace = path.join(base, "repo");
  await mkdir(workspace);
  await write("a.ts", "one");
  checkpoints = openCheckpoints({
    workspaceRoot: workspace,
    sessionId: "session",
    dir: path.join(base, "checkpoints"),
  });
  checkpoints.beginTurn("Go");
});
afterEach(async () => {
  // The Turn's first snapshot may still be on its way.
  await checkpoints.turnChanges();
  checkpoints.close();
  await rm(base, { recursive: true, force: true });
});

const write = (file: string, content: string) =>
  Bun.write(path.join(workspace, file), content);

const background = createBackgroundCommands();
afterAll(() => background.closeAll());

/** An agent's tools. What each call gives is what the model reads of it. */
function agent(
  options: {
    askUser?: AskUser;
    runTask?: RunTask;
    checkpoints?: Checkpoints;
  } = {},
) {
  const record = options.checkpoints ?? checkpoints;
  const runTool = createGuardedRunTool({
    workspaceRoot: workspace,
    mode: "build",
    sandbox: { isOn: false, reason: "tests" },
    reads: createFileReads(),
    repeatedCalls: createRepeatedCalls({
      workspaceRoot: workspace,
      checkpoints: record,
    }),
    background,
    permissions: createPermissions({
      workspaceRoot: workspace,
      rules: () => [],
      ask: async () => ({ allow: "no", feedback: null }),
      sandboxed: true,
    }),
    ...options,
    checkpoints: record,
  });
  return async (name: string, input: unknown): Promise<string> => {
    try {
      const { value } = modelOutputOf(name, await runTool(name, input));
      return typeof value === "string" ? value : JSON.stringify(value);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
}

const WARNING = "this same call was made";

/** Which of the results, from 1, carry the warning. */
const warnedAt = (results: readonly string[]) =>
  results.flatMap((result, index) =>
    result.includes(WARNING) ? [index + 1] : [],
  );

type Run = ReturnType<typeof agent>;

/** Makes the calls one after the other. */
async function inOrder(...calls: (() => Promise<string>)[]) {
  const results: string[] = [];
  for (const call of calls) {
    results.push(await call());
  }
  return results;
}

const bash = (run: Run, command: string) => () => run("bash", { command });

test("the third same call says so, with its result, and the second doesn't", async () => {
  const run = agent();
  const read = () => run("read_file", { path: "a.ts" });

  expect(await read()).toBe("1\tone");
  expect(await read()).toBe("1\tone");
  const third = await read();
  expect(third).toStartWith("1\tone\n");
  expect(third).toContain(`${WARNING} 3 times in this turn`);
  expect(await read()).toContain(`${WARNING} 4 times in this turn`);
});

test("nested keys in another order are the same call", async () => {
  const run = agent();
  const results = await inOrder(
    () => run("todo_write", { todos: [{ content: "A", status: "pending" }] }),
    () => run("todo_write", { todos: [{ status: "pending", content: "A" }] }),
    () => run("todo_write", { todos: [{ content: "A", status: "pending" }] }),
  );

  expect(warnedAt(results)).toEqual([3]);
});

test("different nested values, or another order of a list, are different calls", async () => {
  const run = agent();
  const list = (...contents: string[]) =>
    run("todo_write", {
      todos: contents.map((content) => ({ content, status: "pending" })),
    });
  const results = await inOrder(
    () => list("A", "B"),
    () => list("A", "C"),
    () => list("B", "A"),
    () => list("A", "D"),
  );

  expect(new Set(results).size).toBe(1);
  expect(warnedAt(results)).toEqual([]);
});

test("an edit in between starts the count again, for reads and for commands", async () => {
  const run = agent();
  const read = () => run("read_file", { path: "a.ts" });
  // Not known to only read, as a test run isn't.
  const check = bash(run, "sh -c 'echo checked'");
  const edit = () =>
    run("edit_file", { path: "a.ts", oldString: "one", newString: "two" });
  const results = await inOrder(
    read,
    check,
    read,
    check,
    edit,
    read,
    check,
    read,
    check,
    read,
    check,
  );

  expect(results[4]).toContain("Made 1 replacement");
  expect(warnedAt(results)).toEqual([10, 11]);
});

test("a file that only a command changed starts the count again too", async () => {
  const run = agent();
  const check = bash(run, "sh -c 'echo checked'");

  expect(
    warnedAt(
      await inOrder(check, check, bash(run, "echo two > a.ts"), check, check),
    ),
  ).toEqual([]);
});

test("a command that changes files each time isn't repeating itself", async () => {
  const run = agent();
  const next = bash(run, "echo step >> steps.log");

  expect(warnedAt(await inOrder(next, next, next, next))).toEqual([]);
  expect(await Bun.file(path.join(workspace, "steps.log")).text()).toBe(
    "step\n".repeat(4),
  );
});

test("looking around between two runs of a command changes nothing", async () => {
  const run = agent();
  const check = bash(run, "sh -c 'echo checked'");
  const results = await inOrder(
    check,
    () => run("read_file", { path: "a.ts" }),
    check,
    bash(run, "cat a.ts && ls | head -5"),
    check,
  );

  expect(warnedAt(results)).toEqual([5]);
});

test("a read that gives something else than before isn't a repeat", async () => {
  const run = agent();
  const read = () => run("read_file", { path: "a.ts" });
  // Not known to only read: a test run says what changed in its result too.
  const show = bash(run, "sh -c 'cat a.ts'");
  const search = () => run("grep", { pattern: "one|changed" });
  const save = async () => {
    // The user, in their editor: no tool changed it.
    await write("a.ts", "changed by the user");
    return "";
  };

  expect(
    warnedAt(
      await inOrder(
        ...[read, show, search],
        ...[read, show, search],
        save,
        ...[read, show, search],
      ),
    ),
  ).toEqual([]);
});

test("reading a background command's output again is never a repeat", async () => {
  const run = agent();
  const started = await run("bash", {
    command: "sleep 30",
    runInBackground: true,
  });
  const { backgroundId } = z
    .object({ backgroundId: z.string() })
    .parse(JSON.parse(started));
  const look = () => run("bash_output", { id: backgroundId });

  expect(warnedAt(await inOrder(look, look, look, look))).toEqual([]);
});

test("a call that fails the same way three times says so with its error", async () => {
  const run = agent();
  await run("read_file", { path: "a.ts" });
  const edit = () =>
    run("edit_file", { path: "a.ts", oldString: "nope", newString: "x" });
  const results = await inOrder(edit, edit, edit);

  expect(results[2]).toContain("oldString not found");
  expect(warnedAt(results)).toEqual([3]);
});

test("the same question three times, with the same answer, is a repeat", async () => {
  const run = agent({
    askUser: async () => ({ answer: "Yes", custom: false }),
  });
  const ask = () =>
    run("question", {
      question: "Go on?",
      options: [{ label: "Yes" }, { label: "No" }],
    });

  expect(warnedAt(await inOrder(ask, ask, ask))).toEqual([3]);
});

test("a read doesn't wait for a command that still runs", async () => {
  const run = agent();
  const ended: string[] = [];
  const command = bash(run, "touch started; sleep 1")().then(() =>
    ended.push("command"),
  );
  while (!(await Bun.file(path.join(workspace, "started")).exists())) {
    await Bun.sleep(10);
  }
  await run("read_file", { path: "a.ts" });
  ended.push("read");
  await command;

  expect(ended).toEqual(["read", "command"]);
});

test("two commands in turns are both repeats", async () => {
  const run = agent();
  const check = bash(run, "sh -c 'echo checked'");
  const lint = bash(run, "sh -c 'echo linted'");

  expect(
    warnedAt(await inOrder(check, lint, check, lint, check, lint)),
  ).toEqual([5, 6]);
});

test("how long a command took is no new result, and any other number is", async () => {
  const run = agent();
  // `$$` is another number each time.
  const timed = bash(
    run,
    `sh -c 'echo "3 pass [$$.25ms]"; echo "$$ms in all"'`,
  );
  const counted = bash(run, `sh -c 'echo "$$ rows"'`);

  expect(warnedAt(await inOrder(timed, timed, timed))).toEqual([3]);
  expect(warnedAt(await inOrder(counted, counted, counted))).toEqual([]);
});

test("whatever the user changed in a file is something new", async () => {
  const run = agent();
  const read = () => run("read_file", { path: "a.ts" });
  const show = bash(run, "cat a.ts");
  const save = (content: string) => async () => {
    await write("a.ts", content);
    return "";
  };
  const contents = [
    ...["top\nwait 5s\nend", "top\nwait 7s\nend", "top\nwait 9s\nend"],
    ...["top\nx\ny\nend", "top\ny\nx\nend", "top\nx\ny\nend"],
  ];
  const results = await inOrder(
    ...contents.flatMap((content) => [save(content), read, show]),
  );

  expect(results.at(-1)).toContain("top");
  expect(warnedAt(results)).toEqual([]);
});

test("the lines of a test run can come in any order", async () => {
  const run = agent();
  // Outside the project, so that `/undo` has no change on record.
  const order = path.join(base, "order.txt");
  const check = bash(run, `sh -c 'cat ${order}'`);
  const next = (text: string) => async () => {
    await Bun.write(order, text);
    return check();
  };
  const results = await inOrder(
    next("a pass\nb fail\n"),
    next("b fail\na pass\n"),
    next("a pass\nb fail\n"),
  );

  expect(results[1]).toContain("b fail\\na pass");
  expect(warnedAt(results)).toEqual([3]);
});

test("the file that a long output goes to is no new result", async () => {
  const run = agent();
  const long = bash(run, "seq 1 20000");
  const results = await inOrder(long, long, long);

  expect(results[0]).toContain("newcode-output-");
  expect(warnedAt(results)).toEqual([3]);
});

test("a command that waits is looking again, not repeating itself", async () => {
  const run = agent();
  const poll = bash(run, "sleep 0.01; echo pending");
  const pollAfter = bash(run, "echo pending\nsleep 0.01");
  // Only names it.
  const search = bash(run, "grep -c sleep a.ts");

  expect(warnedAt(await inOrder(poll, poll, poll, poll))).toEqual([]);
  expect(warnedAt(await inOrder(pollAfter, pollAfter, pollAfter))).toEqual([]);
  expect(warnedAt(await inOrder(search, search, search))).toEqual([3]);
});

test("the same task is a repeat, whatever words its report has", async () => {
  let reports = 0;
  const run = agent({
    runTask: async () => {
      reports += 1;
      return {
        agent: "explore",
        outcome: "completed",
        text: `Report ${reports}`,
        cut: false,
        sessionId: `child-${reports}`,
      };
    },
  });
  const task = () =>
    run("task", { agent: "explore", description: "Look", prompt: "Find it" });
  const results = await inOrder(task, task, task);

  expect(results[1]).toContain("Report 2");
  expect(warnedAt(results)).toEqual([3]);
});

test("a task that works at last isn't a repeat of those that failed", async () => {
  let tries = 0;
  const run = agent({
    runTask: async () => {
      tries += 1;
      return {
        agent: "explore",
        outcome: tries < 3 ? "failed" : "completed",
        text: "",
        cut: false,
        sessionId: `child-${tries}`,
      };
    },
  });
  const task = () =>
    run("task", { agent: "explore", description: "Look", prompt: "Find it" });

  expect(warnedAt(await inOrder(task, task, task))).toEqual([]);
});

test("a call that ends after its turn doesn't count in the next one", async () => {
  const run = agent();
  const check = bash(
    run,
    "touch started; while [ ! -e go ]; do :; done; echo checked",
  );
  const late = check();
  while (!(await Bun.file(path.join(workspace, "started")).exists())) {
    await Bun.sleep(10);
  }
  checkpoints.beginTurn("Go on");
  await run("read_file", { path: "a.ts" });
  await write("go", "");
  await late;

  expect(warnedAt(await inOrder(check, check, check))).toEqual([3]);
});

test("where commands can't be recorded, their results still tell", async () => {
  const uncovered = openCheckpoints({
    workspaceRoot: workspace,
    sessionId: "uncovered",
    dir: path.join(base, "uncovered"),
    limits: { ...CHECKPOINT_LIMITS, maxFiles: 0 },
  });
  uncovered.beginTurn("Go");
  const run = agent({ checkpoints: uncovered });
  const check = bash(run, "sh -c 'echo checked'");
  const read = () => run("read_file", { path: "a.ts" });
  const edit = () =>
    run("edit_file", { path: "a.ts", oldString: "one", newString: "two" });
  const results = await inOrder(read, check, check, edit, check, check, check);
  await uncovered.turnChanges();
  uncovered.close();

  expect(results[3]).toContain("Made 1 replacement");
  expect(warnedAt(results)).toEqual([7]);
});

test("each turn counts from the start", async () => {
  const run = agent();
  const read = () => run("read_file", { path: "a.ts" });
  await inOrder(read, read);
  checkpoints.beginTurn("Go on");

  expect(warnedAt(await inOrder(read, read, read))).toEqual([3]);
});

test("another agent on the same files counts its own calls", async () => {
  const parent = agent();
  const other = agent();
  const read = (run: Run) => () => run("read_file", { path: "a.ts" });

  expect(
    warnedAt(
      await inOrder(
        read(parent),
        read(parent),
        read(other),
        read(other),
        read(parent),
      ),
    ),
  ).toEqual([5]);
});
