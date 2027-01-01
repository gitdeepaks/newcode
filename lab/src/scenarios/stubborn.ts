import assert from "node:assert/strict";
import { chat, IDLE, type Scenario } from "../scenario";
import type { Step } from "../script";
import { sayLong } from "./work";

const call = (tool: string, input: object = {}): Step => ({
  calls: [{ tool, input }],
});
const read = (path: string) => call("read_file", { path });
const edit = (path: string, oldString: string, newString: string) =>
  call("edit_file", { path, oldString, newString });
const DONE: Step = { text: "Work done." };

/** The fourth round of attacks: what stands in the way of the agent's work. */
export const stubborn: Scenario[] = [
  {
    name: "pipes, sockets and devices in the project hang nothing",
    async run(lab) {
      await lab.sh(
        "git init -q; mkfifo pipe.txt; ln -s /dev/zero zero.txt; ln -s /dev/random any.log; echo kiwi > a.txt; bun -e 'Bun.listen({ unix: \"s.sock\", socket: { data() {} } }); process.exit(0)'",
      );
      await lab.model({
        look: [
          call("grep", { pattern: "kiwi" }),
          call("list_directory", { path: ".", recursive: true }),
          read("pipe.txt"),
          read("zero.txt"),
          read("a.txt"),
          edit("a.txt", "kiwi", "fig"),
          DONE,
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[look]]");
      // `zero.txt` leads out of the project. A yes must not read it for ever.
      const question = await window.waitFor("leads out of the project");
      assert.match(question, /zero\.txt/);
      await window.keys("Down", "Enter");
      await window.waitFor(IDLE, 20);
      assert.equal(await lab.read("project/a.txt"), "fig\n");
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await lab.read("project/a.txt"), "kiwi\n");
    },
  },
  {
    name: "a file of 5 MB in one line is searched, read and never spoiled",
    async run(lab) {
      await lab.sh(
        `bun -e 'await Bun.write("min.js", "var a=1;".repeat(600_000) + "var kiwi=1;" + "var b=2;".repeat(30_000))'`,
      );
      await lab.model({
        look: [
          call("grep", { pattern: "kiwi" }),
          read("min.js"),
          edit("min.js", "var kiwi=1;", "var kiwi=2;"),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[look]]");
      for (const result of await lab.toolResults()) {
        assert.ok(result.length < 200_000, String(result.length));
      }
      assert.equal(
        await lab.sh("tr -d 12 < min.js | wc -c | tr -d ' '"),
        "4410010\n",
      );
      await window.say("fine?");
      await window.waitFor("Echo: fine?");
    },
  },
  {
    name: "a repository without a commit, and one on no branch",
    async run(lab) {
      await lab.sh("git init -q; echo one > a.txt; git add a.txt");
      await lab.model({
        empty: [
          call("git_status"),
          call("git_diff"),
          call("git_log"),
          read("a.txt"),
          edit("a.txt", "one", "two"),
          DONE,
        ],
        detached: [
          read("a.txt"),
          edit("a.txt", "one", "three"),
          call("git_commit", { message: "Three", files: ["a.txt"] }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[empty]]", { args: ["--yolo"] });
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(
        await lab.sh("cat a.txt; git status --porcelain"),
        "one\nA  a.txt\n",
      );
      await lab.sh("git commit -qm first; git switch -q --detach");
      await window.say("go [[detached]]");
      await window.waitFor("committed");
      await window.waitFor(IDLE);
      assert.equal(await lab.sh("git log --format=%s"), "Three\nfirst\n");
    },
  },
  {
    name: "a commit while git is locked says why, and the lock stays",
    async run(lab) {
      await lab.sh("git init -q; echo one > a.txt; touch .git/index.lock");
      await lab.model({
        work: [call("git_commit", { message: "Add", files: ["a.txt"] }), DONE],
      });
      const window = await chat(lab, "go [[work]]", { args: ["--yolo"] });
      assert.match(await window.screen(), /failed: fatal: Unable to create/);
      assert.ok(await lab.exists("project/.git/index.lock"));
    },
  },
  {
    name: "a project opened through a link: edits, /undo and @ work",
    async run(lab) {
      await lab.sh("mkdir real; echo one > real/a.txt; ln -s real linked");
      await lab.model({
        work: [read("a.txt"), edit("a.txt", "one", "two"), DONE],
      });
      const window = await lab.newcode({ cwd: `${lab.project}/linked` });
      await window.say("go [[work]]");
      await window.waitFor("Work done.");
      await window.waitFor(IDLE);
      assert.equal(await lab.read("project/real/a.txt"), "two\n");
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await lab.read("project/real/a.txt"), "one\n");
      await window.type("@a.t");
      await window.waitFor("a.txt");
    },
  },
  {
    name: "a home that can't be written to: the work goes on without /undo",
    async run(lab) {
      await lab.write("project/a.txt", "one\n");
      await lab.sh(
        'mkdir -p "$HOME/.local/share" "$HOME/.config/newcode"; chmod 500 "$HOME/.local/share" "$HOME/.config/newcode" "$HOME/.local"',
      );
      try {
        await lab.model({
          work: [read("a.txt"), edit("a.txt", "one", "two"), DONE],
        });
        const window = await chat(lab, "go [[work]]");
        assert.equal(await lab.read("project/a.txt"), "two\n");
        await window.say("/undo");
        await Bun.sleep(700);
        assert.doesNotMatch(await window.screen(), / at .*index\.js/);
        await window.keys("Escape");
      } finally {
        await lab.sh(
          'chmod 700 "$HOME/.local" "$HOME/.local/share" "$HOME/.config/newcode"',
        );
      }
    },
  },
  {
    name: "two newcodes in one project: each undoes only its own change",
    async run(lab) {
      await lab.sh("git init -q; echo one > a.txt; echo one > b.txt");
      await lab.model({
        a: [read("a.txt"), edit("a.txt", "one", "from a"), DONE],
        b: [read("b.txt"), edit("b.txt", "one", "from b"), DONE],
      });
      const first = await lab.newcode();
      const second = await lab.newcode();
      await Promise.all([first.say("go [[a]]"), second.say("go [[b]]")]);
      await Promise.all([first.waitFor(IDLE, 20), second.waitFor(IDLE, 20)]);
      assert.equal(await lab.sh("cat a.txt b.txt"), "from a\nfrom b\n");
      await first.say("/undo");
      await first.waitFor("Undid");
      assert.equal(await lab.sh("cat a.txt b.txt"), "one\nfrom b\n");
      await second.say("/undo");
      await second.waitFor("Undid");
      assert.equal(await lab.sh("cat a.txt b.txt"), "one\none\n");
    },
  },
  {
    name: "two commands that delete in one step: a no counts for each",
    async run(lab) {
      await lab.sh("mkdir one two; touch one/f two/f");
      const remove = (folder: string) => ({
        tool: "bash",
        input: { command: `rm -rf ../project/${folder}` },
      });
      await lab.model({
        work: [{ calls: [remove("one"), remove("two")] }, DONE],
      });
      const window = await lab.newcode();
      await window.say("go [[work]]");
      for (const folder of ["one", "two"]) {
        await window.waitFor(`rm -rf ../project/${folder}  deletes folders`);
        // A question that has just opened takes no keys yet.
        await Bun.sleep(900);
        await window.keys("Escape");
      }
      await window.waitFor("Work done.");
      assert.equal(await lab.sh("ls"), "one\ntwo\n");
    },
  },
  {
    name: "twenty-five calls in one step are all answered, in order",
    async run(lab) {
      const files = Array.from({ length: 25 }, (_, i) => `f${i}.txt`);
      for (const file of files) {
        await lab.write(`project/${file}`, `in ${file}\n`);
      }
      const calls = files.map((path) => ({
        tool: "read_file",
        input: { path },
      }));
      await lab.model({ many: [{ calls }, DONE] });
      await chat(lab, "go [[many]]");
      const results = await lab.toolResults();
      assert.equal(results.length, 25);
      for (const [i, result] of results.entries()) {
        assert.match(result, new RegExp(`in f${i}\\.txt`));
      }
    },
  },
  {
    name: "a file that goes, or becomes a folder, between read and edit",
    async run(lab) {
      await lab.sh("echo one > a.txt; echo one > b.txt");
      await lab.model({
        work: [
          read("a.txt"),
          read("b.txt"),
          call("bash", {
            command: "rm a.txt b.txt; mkdir b.txt; echo x > b.txt/in",
          }),
          edit("a.txt", "one", "two"),
          edit("b.txt", "one", "two"),
          call("write_file", { path: "b.txt/in/deep.txt", content: "x" }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]", { args: ["--yolo"] });
      assert.equal(await lab.sh("ls; cat b.txt/in"), "b.txt\nx\n");
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await lab.sh("cat a.txt b.txt"), "one\none\n");
    },
  },
  {
    name: "the user switches the branch between turns: /undo stays careful",
    async run(lab) {
      await lab.sh(
        "git init -q -b main; echo one > a.txt; git add -A; git commit -qm one; git switch -qc other; echo other > a.txt; git commit -qam other; git switch -q main",
      );
      await lab.model({
        work: [read("a.txt"), edit("a.txt", "one", "two"), DONE],
      });
      const window = await chat(lab, "go [[work]]");
      await lab.sh("git commit -qam two; git switch -q other");
      await window.say("/undo");
      await window.waitFor("changed since");
      assert.equal(
        await lab.sh("cat a.txt; git status --porcelain"),
        "other\n",
      );
    },
  },
  {
    name: "a title with line breaks and colour codes stays on one row",
    async run(lab) {
      const window = await chat(lab);
      await lab.sql(
        `UPDATE "Session" SET "title" = E'Red \\x1b[31mhot\\x1b[0m\\n\\n\\tnews ' || repeat('long ', 80) RETURNING id`,
      );
      await window.say("/sessions");
      const screen = await window.waitFor("Red hot news");
      assert.match(screen, /Red hot news.* [AP]M/);
    },
  },
  {
    name: "a summary that fails says so, and the session goes on",
    timeoutS: 90,
    async run(lab) {
      await lab.model({ big: [{ text: "Read it." }] });
      const window = await chat(lab, "hello [[big]]");
      await sayLong(window, "first", "second", "third", "fourth");
      await lab.fail({ match: "model:compaction", times: 50, status: 500 });
      await window.say("/compact");
      const screen = await window.waitFor("Model provider overloaded", 40);
      assert.doesNotMatch(screen, /\{"|undefined/);
      await lab.control({ faults: [] });
      await window.say("still here?");
      await window.waitFor("Echo: still here?", 20);
    },
  },
  {
    name: "Esc pressed forty times stops once, and nothing is lost",
    async run(lab) {
      await lab.model({
        long: [{ text: "Words and words. ".repeat(200), chunkMs: 50 }],
      });
      const window = await lab.newcode();
      await window.say("go [[long]]");
      await window.waitFor("Words and words.");
      for (let i = 0; i < 40; i++) {
        await window.keys("Escape");
      }
      // Once nothing runs, Esc leads back to the home screen.
      await window.waitFor("Press Enter to open chat");
      await window.say("/sessions");
      await window.waitFor("Lab session");
      await window.keys("Enter");
      await window.waitFor("Words and words.");
      await window.say("and now?");
      await window.waitFor("Echo: and now?");
    },
  },
  {
    name: "a folder 40 deep, and names of 250 and of too many letters",
    async run(lab) {
      const deep = Array.from({ length: 40 }, (_, i) => `f-${i}`).join("/");
      const long = `${"n".repeat(246)}.txt`;
      await lab.model({
        work: [
          call("write_file", { path: `${deep}/a.txt`, content: "deep\n" }),
          call("write_file", { path: long, content: "long\n" }),
          call("write_file", { path: `${"x".repeat(300)}.txt`, content: "no" }),
          read(`${deep}/a.txt`),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]");
      assert.equal(await lab.read(`project/${deep}/a.txt`), "deep\n");
      await window.say("/undo");
      await window.waitFor("Undid 2 file changes");
      assert.equal(await lab.sh("find . -type f"), "");
    },
  },
  {
    name: "the C locale and another time zone don't spoil a letter",
    async run(lab) {
      await lab.model({
        work: [
          call("write_file", { path: "é.txt", content: "naïve 😀\n" }),
          call("bash", { command: "cat é.txt" }),
          DONE,
        ],
      });
      const window = await chat(lab, "ça va 你好 [[work]]", {
        args: ["--yolo"],
        env: { LANG: "C", LC_ALL: "C", TZ: "Pacific/Kiritimati" },
      });
      assert.equal(await lab.read("project/é.txt"), "naïve 😀\n");
      assert.match((await lab.toolResults()).join("\n"), /naïve 😀/);
      assert.match(await window.screen(), /ça va 你好/);
    },
  },
];
