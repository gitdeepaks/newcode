import assert from "node:assert/strict";
import { chat, IDLE, RUNS_COMMANDS, type Scenario } from "../scenario";
import type { Step } from "../script";

const call = (tool: string, input: object = {}): Step => ({
  calls: [{ tool, input }],
});
const DONE: Step = { text: "Work done." };

export const files: Scenario[] = [
  {
    name: "every file tool does its work, in names of any script",
    async run(lab) {
      await lab.write("project/a.ts", "const a = 1;\nconst b = 2;\n");
      await lab.write("project/पाठ/नया लेख.txt", "नमस्ते दुनिया\n");
      await lab.model({
        work: [
          call("read_file", { path: "a.ts" }),
          call("edit_file", {
            path: "a.ts",
            oldString: "const a = 1;",
            newString: "const a = 10;",
          }),
          call("multi_edit", {
            path: "a.ts",
            edits: [
              { oldString: "= 10", newString: "= 11" },
              { oldString: "= 2", newString: "= 22" },
            ],
          }),
          call("write_file", { path: "new/deep.txt", content: "hello\n" }),
          call("read_file", { path: "पाठ/नया लेख.txt" }),
          call("edit_file", {
            path: "पाठ/नया लेख.txt",
            oldString: "दुनिया",
            newString: "भारत",
          }),
          call("grep", { pattern: "भारत" }),
          call("glob", { pattern: "**/*.txt" }),
          call("list_directory", { path: "." }),
          call("delete_file", { path: "new/deep.txt" }),
          DONE,
        ],
      });
      await chat(lab, "go [[work]]");
      assert.equal(
        await lab.read("project/a.ts"),
        "const a = 11;\nconst b = 22;\n",
      );
      assert.equal(await lab.read("project/पाठ/नया लेख.txt"), "नमस्ते भारत\n");
      assert.ok(!(await lab.exists("project/new/deep.txt")));
      const results = await lab.toolResults();
      assert.match(results[6] ?? "", /नया लेख\.txt/);
      assert.match(results[7] ?? "", /deep\.txt/);
    },
  },
  {
    name: "a file that isn't UTF-8 stays as it is, and the model is told why",
    async run(lab) {
      await lab.sh("printf 'caf\\351 \\n' > latin.txt; mkfifo pipe");
      await lab.model({
        work: [
          call("read_file", { path: "latin.txt" }),
          call("edit_file", {
            path: "latin.txt",
            oldString: "caf",
            newString: "CAF",
          }),
          call("read_file", { path: "pipe" }),
          DONE,
        ],
      });
      await chat(lab, "go [[work]]");
      assert.match(await lab.sh("xxd -p latin.txt"), /^636166e9200a/);
      const results = await lab.toolResults();
      assert.match(results[1] ?? "", /UTF-8/);
      assert.equal(results.length, 3);
    },
  },
  {
    name: "a file the user changed since the agent read it isn't overwritten",
    async run(lab) {
      await lab.write("project/a.txt", "one\n");
      await lab.model({
        read: [call("read_file", { path: "a.txt" }), DONE],
        edit: [
          call("edit_file", {
            path: "a.txt",
            oldString: "one",
            newString: "two",
          }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[read]]");
      await lab.write("project/a.txt", "one, and mine\n");
      await window.say("now [[edit]]");
      await window.waitUntilGone(IDLE);
      await window.waitFor(IDLE);
      assert.equal(await lab.read("project/a.txt"), "one, and mine\n");
    },
  },
  {
    name: "/undo, /redo and /diff follow the files, with git and without",
    async run(lab) {
      await lab.write("project/a.txt", "before\n");
      await lab.model({
        change: [
          call("read_file", { path: "a.txt" }),
          call("edit_file", {
            path: "a.txt",
            oldString: "before",
            newString: "after",
          }),
          call("bash", { command: "echo made > made.txt" }),
          DONE,
        ],
      });
      for (const git of [false, true]) {
        if (git) {
          await lab.sh("git init -q && git add -A && git commit -qm first");
        }
        const window = await chat(lab, "go [[change]]", {
          args: RUNS_COMMANDS,
        });
        await window.say("/diff");
        await window.waitFor("2 files: 1 added");
        await window.keys("Escape");
        await window.waitFor(IDLE);
        await window.say("/undo");
        await window.waitFor(/Undid|undone/i);
        assert.equal(await lab.read("project/a.txt"), "before\n");
        assert.ok(!(await lab.exists("project/made.txt")));
        await window.say("/redo");
        await window.waitFor(/Redid|Redone|took back/i);
        assert.equal(await lab.read("project/a.txt"), "after\n");
        await window.say("/undo");
        while (
          (await lab.exists("project/made.txt")) ||
          (await lab.read("project/a.txt")) !== "before\n"
        ) {
          await Bun.sleep(50);
        }
        await window.close();
      }
    },
  },
  {
    name: "a killed newcode: the next one opens the session, and can undo it",
    async run(lab) {
      await lab.write("project/a.txt", "before\n");
      await lab.model({
        change: [call("write_file", { path: "b.txt", content: "new\n" }), DONE],
      });
      const first = await chat(lab, "go [[change]]");
      await first.kill();
      const second = await lab.newcode();
      await second.say("/sessions");
      await second.waitFor("Lab session");
      await second.keys("Enter");
      await second.waitFor("Work done.");
      await second.say("/undo");
      while (await lab.exists("project/b.txt")) {
        await Bun.sleep(50);
      }
    },
  },
  {
    name: "git: a name in Hindi is readable, and a hook that fails stops the commit",
    async run(lab) {
      await lab.sh("git init -q");
      await lab.write("project/नया.txt", "x\n");
      await lab.write(
        "project/.git/hooks/pre-commit",
        "#!/bin/sh\necho the hook says no >&2\nexit 1\n",
      );
      await lab.sh("chmod +x .git/hooks/pre-commit");
      await lab.model({
        git: [
          call("git_status"),
          call("git_commit", { message: "add it", all: true }),
          DONE,
        ],
      });
      await chat(lab, "go [[git]]", { args: RUNS_COMMANDS });
      const [status, commit] = await lab.toolResults();
      assert.match(status ?? "", /नया\.txt/);
      assert.match(commit ?? "", /the hook says no/);
      assert.equal(await lab.sh("git log --oneline 2>/dev/null || true"), "");
    },
  },
];
