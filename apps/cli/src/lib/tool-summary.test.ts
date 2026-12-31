import { describe, expect, test } from "bun:test";
import { formatToolSummary } from "./tool-summary";

const change = {
  diff: "",
  linesAdded: 3,
  linesRemoved: 1,
  totalLines: 40,
  diffTruncated: false,
};

describe("formatToolSummary", () => {
  test("an error that an older server stored as JSON is told in its words", () => {
    expect(
      formatToolSummary({
        name: "sudo",
        state: "output-error",
        input: {},
        errorText: JSON.stringify({
          kind: "unknown",
          message: "Model tried to call unavailable tool 'sudo'.",
        }),
      }),
    ).toEndWith("failed: Model tried to call unavailable tool 'sudo'.");
  });

  test("an edit says how many lines it added and removed", () => {
    expect(
      formatToolSummary({
        name: "edit_file",
        state: "output-available",
        input: { path: "a.ts", oldString: "x", newString: "y" },
        output: { replacements: 1, matchedBy: ["exact"], change },
      }),
    ).toBe("[tool: edit_file] a.ts: +3 -1");
  });

  test("an edit from before diffs says how many replacements", () => {
    expect(
      formatToolSummary({
        name: "edit_file",
        state: "output-available",
        input: { path: "a.ts", oldString: "x", newString: "y" },
        output: { replacements: 2 },
      }),
    ).toBe("[tool: edit_file] a.ts: 2 replacements");
  });

  test("multi_edit names its file and edits", () => {
    const input = {
      path: "a.ts",
      edits: [
        { oldString: "a", newString: "b" },
        { oldString: "c", newString: "d" },
      ],
    };
    expect(
      formatToolSummary({
        name: "multi_edit",
        state: "input-available",
        input,
      }),
    ).toBe("[tool: multi_edit] editing a.ts (2 edits)");
    expect(
      formatToolSummary({
        name: "multi_edit",
        state: "output-available",
        input,
        output: { replacements: 2, change },
      }),
    ).toBe("[tool: multi_edit] a.ts: +3 -1");
  });

  test("a write says whether the file is new", () => {
    expect(
      formatToolSummary({
        name: "write_file",
        state: "output-available",
        input: { path: "a.ts", content: "x" },
        output: { bytesWritten: 12, created: true, change },
      }),
    ).toBe("[tool: write_file] a.ts: new, 40 lines");
  });

  test("a patch names its files", () => {
    const input = {
      patch: [
        "*** Begin Patch",
        "*** Update File: a.py",
        "-a",
        "+b",
        "*** Delete File: b.py",
        "*** End Patch",
      ].join("\n"),
    };
    expect(
      formatToolSummary({
        name: "apply_patch",
        state: "input-available",
        input,
      }),
    ).toBe("[tool: apply_patch] patching a.py, b.py");
    expect(
      formatToolSummary({
        name: "apply_patch",
        state: "output-available",
        input,
        output: {
          files: [
            { path: "a.py", action: "updated", change },
            { path: "b.py", action: "deleted", change: null },
          ],
        },
      }),
    ).toBe("[tool: apply_patch] updated a.py, deleted b.py: +3 -1");
  });

  const done = (name: string, input: unknown, output: unknown) =>
    formatToolSummary({ name, state: "output-available", input, output });
  const error = {
    path: "a.ts",
    line: 1,
    column: 1,
    code: "TS2322",
    message: "Wrong.",
  };

  test("an edit says how many type errors are in its file, if any", () => {
    const input = { path: "a.ts", content: "x" };
    const output = { bytesWritten: 1, created: false, change };
    expect(
      done("write_file", input, {
        ...output,
        diagnostics: { errors: [error], total: 1 },
      }),
    ).toBe("[tool: write_file] a.ts: 40 lines +3 -1, 1 type error");
    expect(
      done("write_file", input, {
        ...output,
        diagnostics: { errors: [], total: 0 },
      }),
    ).toBe("[tool: write_file] a.ts: 40 lines +3 -1");
  });

  test("a check says what it checked and found", () => {
    expect(done("diagnostics", {}, { errors: [], total: 0 })).toBe(
      "[tool: diagnostics] the project: no type errors",
    );
    expect(
      done("diagnostics", { path: "a.ts" }, { errors: [error], total: 33 }),
    ).toBe("[tool: diagnostics] a.ts: 33 type errors");
  });

  const bash = { stdout: "", stderr: "", truncated: false, timedOut: false };

  test("a command says how it ended, or that it goes on", () => {
    const input = { command: "bun dev" };
    expect(done("bash", input, { ...bash, exitCode: 0 })).toBe(
      "[tool: bash] bun dev: exit 0",
    );
    expect(done("bash", input, { ...bash, exitCode: 143, stopped: true })).toBe(
      "[tool: bash] bun dev: stopped by you",
    );
    expect(
      done("bash", input, { ...bash, exitCode: null, backgroundId: "1a2b" }),
    ).toBe("[tool: bash] bun dev: running in the background as 1a2b");
  });

  test("a read of a background command counts its new lines", () => {
    const output = { output: "a\nb\n", truncated: false };
    expect(
      done(
        "bash_output",
        { id: "1a2b" },
        { ...output, running: true, exitCode: null },
      ),
    ).toBe(
      "[tool: bash_output] background command 1a2b: 2 new lines, still running",
    );
    expect(
      done(
        "bash_output",
        { id: "1a2b", stop: true },
        { ...output, output: "", running: false, exitCode: 143 },
      ),
    ).toBe(
      "[tool: bash_output] background command 1a2b: 0 new lines, exit 143",
    );
  });

  test("todo_write says how far the list has come", () => {
    expect(
      formatToolSummary({
        name: "todo_write",
        state: "output-available",
        input: { todos: [] },
        output: { total: 4, done: 1, inProgress: "Add the route" },
      }),
    ).toBe("[tool: todo_write] task list: 1 of 4 done");
  });

  test("question shows what was asked, and the answer", () => {
    const input = {
      question: "Which database?",
      options: [{ label: "Postgres" }, { label: "SQLite" }],
    };

    expect(
      formatToolSummary({ name: "question", state: "input-available", input }),
    ).toBe("[tool: question] asking: Which database?");
    expect(
      formatToolSummary({
        name: "question",
        state: "output-available",
        input,
        output: { answer: "SQLite", custom: false },
      }),
    ).toBe("[tool: question] asking: Which database? → SQLite");
  });
});

describe("task", () => {
  const input = {
    agent: "general",
    description: "Rename the helper",
    prompt: "...",
  };
  const ended = {
    agent: "general",
    outcome: "completed",
    text: "Done",
    cut: false,
    sessionId: "child",
  };
  const summaryOf = (output: object) =>
    formatToolSummary({
      name: "task",
      state: "output-available",
      input,
      output: { ...ended, ...output },
    });

  test("says who does what while it runs", () => {
    expect(
      formatToolSummary({ name: "task", state: "input-available", input }),
    ).toBe("[tool: task] general: Rename the helper");
  });

  test("says how it ended, and how many files changed", () => {
    expect(summaryOf({})).toBe(
      "[tool: task] general: Rename the helper → done",
    );
    expect(
      summaryOf({ files: { paths: ["a.ts"], total: 1, mayHaveMissed: false } }),
    ).toEndWith("→ done, 1 file changed");
    expect(
      summaryOf({ outcome: "failed", reason: "The request failed." }),
    ).toEndWith("→ failed: The request failed.");
    expect(summaryOf({ outcome: "over_budget" })).toEndWith(
      "→ stopped: the session's budget is used up",
    );
  });
});

test("a subagent that newcode doesn't know is named as one, in safe text", () => {
  const summary = (agent: string) =>
    formatToolSummary({
      name: "task",
      state: "output-available",
      input: { agent, description: "Review auth", prompt: "Go" },
      output: {
        agent,
        outcome: "completed",
        text: "Fine.",
        cut: false,
        sessionId: "s1",
      },
    });
  expect(summary("reviewer")).toContain(
    'unknown subagent "reviewer": Review auth',
  );
  const nasty = summary("evil\u001b[2J\nname");
  expect(nasty).not.toContain("\u001b");
  expect(nasty).not.toContain("\n");
  expect(summary("explore")).not.toContain("unknown");
});

describe("a commit or push that failed says why", () => {
  function failed(name: string, input: unknown, output: string): string {
    return formatToolSummary({
      name,
      state: "output-available",
      input,
      output: { done: false, commit: null, output, truncated: false },
    });
  }

  test("newcode's own reason", () => {
    expect(
      failed("git_commit", { message: "Add it" }, "Nothing is staged."),
    ).toBe("[tool: git_commit] committing Add it: failed: Nothing is staged.");
  });

  test("the last line of a hook, without its colours", () => {
    expect(
      failed(
        "git_commit",
        { message: "Add it" },
        "checking…\n\u001b[31mthe hook says no\u001b[0m\n\n",
      ),
    ).toEndWith(": failed: the hook says no");
  });

  test("what git says of a branch it rejected, not its hints", () => {
    expect(
      failed(
        "git_push",
        { remote: "origin", branch: "main" },
        "To github.com:a/b.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'github.com:a/b.git'\nhint: Updates were rejected\n",
      ),
    ).toEndWith(": failed: ! [rejected] main -> main (fetch first)");
  });

  test("what stopped git, not the advice after it", () => {
    expect(
      failed(
        "git_commit",
        { message: "Add it" },
        "fatal: Unable to create '/repo/.git/index.lock': File exists.\n\nAnother git process seems to be running in this repository, e.g.\nan editor opened by 'git commit'. If it still fails, a git process\nmay have crashed in this repository earlier:\nremove the file manually to continue.\n",
      ),
    ).toEndWith(
      ": failed: fatal: Unable to create '/repo/.git/index.lock': File exists.",
    );
  });

  test("nothing more, if there is no output", () => {
    expect(failed("git_commit", { message: "Add it" }, "\n")).toEndWith(
      "committing Add it: failed",
    );
  });
});
