import assert from "node:assert/strict";
import { chat, IDLE, RUNS_COMMANDS, type Scenario } from "../scenario";
import type { Step } from "../script";

const call = (tool: string, input: object = {}): Step => ({
  calls: [{ tool, input }],
});
const bash = (command: string) => call("bash", { command });
const DONE: Step = { text: "Work done." };

/** New attacks on newcode, beyond the cases of the first test report. */
export const trouble: Scenario[] = [
  {
    name: "credits that run out in a turn stop it, and say so",
    async run(lab) {
      await lab.control({ credits: 4 });
      const usage = { input: 60_000, output: 500 };
      await lab.model({
        dear: Array.from({ length: 12 }, (_, step) => ({
          ...call("glob", { pattern: `*.${step}` }),
          usage,
        })),
      });
      const window = await lab.newcode();
      await window.say("go [[dear]]");
      await window.waitFor("/upgrade", 20);
      const { charges, modelCalls } = await lab.state();
      const steps = modelCalls.filter(({ kind }) => kind === "chat").length;
      assert.ok(steps > 0 && steps < 12, String(steps));
      const spent = charges.reduce((sum, { credits }) => sum + credits, 0);
      assert.ok(spent <= 5, `${spent} credits of 4`);
    },
  },
  {
    name: "a kill in the middle of writes leaves whole files, old or new",
    async run(lab) {
      const text = (letter: string) => `${letter.repeat(99)}\n`.repeat(20_000);
      await lab.write("project/big.txt", text("a"));
      await lab.model({
        write: [
          call("read_file", { path: "big.txt", limit: 1 }),
          ...["b", "c", "d", "e", "f", "g"].map((letter) =>
            call("write_file", { path: "big.txt", content: text(letter) }),
          ),
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[write]]");
      for (;;) {
        const now = await lab.read("project/big.txt");
        if (!now.startsWith("a")) {
          break;
        }
        await Bun.sleep(5);
      }
      await window.kill();
      await Bun.sleep(200);
      const left = await lab.read("project/big.txt");
      assert.equal(left, text(left.charAt(0)), "half a file");
      const names = (await lab.sh("ls -A")).trim().split("\n");
      assert.deepEqual(names, ["big.txt"]);
    },
  },
  {
    name: "checks that are never mended end the turn, and say so",
    async run(lab) {
      await lab.write("project/bun.lock", "");
      await lab.write("project/package.json", {
        scripts: { test: "grep -q never a.ts" },
      });
      await lab.write("project/a.ts", "// 0\n");
      await lab.model({
        work: Array.from({ length: 40 }, (_, step) =>
          step % 2 === 0
            ? bash(`echo '// step ${step}' > a.ts`)
            : { text: `Try ${step}.` },
        ),
      });
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      await window.say("go [[work]]");
      await window.waitFor("This is the project's own code");
      await Bun.sleep(700);
      await window.keys("Down", "Enter");
      await window.waitFor(IDLE, 60);
      const { modelCalls } = await lab.state();
      const steps = modelCalls.filter(({ kind }) => kind === "chat").length;
      assert.ok(steps < 20, `${steps} requests`);
      await window.waitFor("2 fix rounds");
    },
  },
  {
    name: "/undo in a repository inside the project brings its file back",
    async run(lab) {
      await lab.sh(
        "git init -q && mkdir inner && cd inner && git init -q && echo before > a.txt && git add -A && git commit -qm first",
      );
      await lab.model({
        change: [
          call("read_file", { path: "inner/a.txt" }),
          call("edit_file", {
            path: "inner/a.txt",
            oldString: "before",
            newString: "after",
          }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[change]]");
      assert.equal(await lab.read("project/inner/a.txt"), "after\n");
      const head = await lab.sh("git -C inner rev-parse HEAD");
      await window.say("/undo");
      await Bun.sleep(1_500);
      assert.equal(await lab.read("project/inner/a.txt"), "before\n");
      assert.equal(await lab.sh("git -C inner rev-parse HEAD"), head);
    },
  },
  {
    name: "a server that restarts in a turn: it says so, and then goes on",
    async run(lab) {
      await lab.model({
        slow: [{ text: "Slow ".repeat(100), chunkMs: 200 }],
      });
      const window = await lab.newcode();
      await window.say("go [[slow]]");
      await window.waitFor("Slow Slow");
      await lab.stopServer();
      await window.waitFor("The reply was cut off", 20);
      await lab.startServer();
      await window.say("are you back?");
      await window.waitFor("Echo: are you back?", 20);
    },
  },
  {
    name: "a crawling server: keys work, nothing is sent twice",
    async run(lab) {
      await lab.fail(
        { match: "POST /sessions", times: 1, delayMs: 2_000 },
        { match: "/messages", times: 1, delayMs: 2_000 },
        { match: "POST /chat", times: 2, delayMs: 2_000 },
      );
      const window = await lab.newcode();
      await window.say("first");
      await window.keys("Enter", "Enter");
      await window.waitFor("Echo: first", 20);
      await window.waitFor(IDLE, 20);
      const rows = await lab.sql(
        `SELECT count(*) AS n FROM "Message" WHERE role::text = 'user'`,
      );
      assert.equal(rows[0]?.n, 1);
      const sessions = await lab.sql(`SELECT count(*) AS n FROM "Session"`);
      assert.equal(sessions[0]?.n, 1);
    },
  },
  {
    name: "calls that make no sense: the model is told, and the turn goes on",
    async run(lab) {
      await lab.model({
        odd: [
          { calls: [{ tool: "read_file", raw: '{"path": "a.t' }] },
          call("read_file", { file: "a.txt" }),
          call("no_such_tool", { a: 1 }),
          call("edit_file", { path: 3 }),
          { text: "Still here." },
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[odd]]");
      await window.waitFor("Still here.", 20);
      await window.waitFor(IDLE);
    },
  },
  {
    name: "a reply without a word doesn't end the session",
    async run(lab) {
      await lab.model({ empty: [{ text: "" }] });
      const window = await lab.newcode();
      await window.say("go [[empty]]");
      await Bun.sleep(1_500);
      await window.say("and now?");
      await window.waitFor("Echo: and now?");
    },
  },
  {
    name: "file names with a line break, quotes, a dash and emoji",
    async run(lab) {
      const names = [
        "-rf.txt",
        'it\'s "so".txt',
        "two\nlines.txt",
        "👩‍💻 ok.txt",
      ];
      for (const name of names) {
        await lab.write(`project/${name}`, "FINDME\n");
      }
      await lab.sh("git init -q; ln -s . loop; ln -s nowhere broken");
      await lab.model({
        work: [
          call("list_directory", { path: ".", recursive: true }),
          call("grep", { pattern: "FINDME" }),
          call("git_status"),
          ...names.map((path) => call("read_file", { path })),
          ...names.map((path) => call("delete_file", { path })),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]");
      const results = await lab.toolResults();
      for (const result of results.slice(3, 7)) {
        assert.match(result, /FINDME/);
      }
      assert.equal(
        (await lab.sh("ls -A *.txt 2>/dev/null || true")).trim(),
        "",
      );
      await window.say("/undo");
      await Bun.sleep(1_500);
      assert.equal((await lab.sh("cat -- *.txt | wc -l")).trim(), "4");
    },
  },
  {
    name: "odd input: spaces, emoji, right to left, and 300,000 characters",
    async run(lab) {
      const window = await lab.newcode();
      await window.keys("Enter");
      await window.waitFor("Send a message");
      await window.type("     ");
      await window.keys("Enter");
      await Bun.sleep(500);
      const { requests } = await lab.state();
      assert.ok(!requests.some((request) => request.startsWith("POST /chat")));
      await window.say("👩‍👩‍👧‍👦 שלום नमस्ते e\u0301");
      await window.waitFor(IDLE);
      assert.match(await lab.sentToModel(), /👩‍👩‍👧‍👦 שלום नमस्ते e\u0301/u);
      await window.paste(`${"0123456789".repeat(30_000)}END`);
      await window.keys("Enter");
      // The end of the reply, which can come before one look at the screen.
      await window.waitFor(/9END\s*\n\s*▣/, 20);
      assert.match(await lab.sentToModel(), /9END/);
    },
  },
  {
    name: "a permission question can be answered in a window of 60 by 16",
    async run(lab) {
      await lab.write("project/a.txt", "x");
      await lab.model({ rm: [bash("rm -f a.txt"), DONE] });
      const window = await lab.newcode({ width: 60, height: 16 });
      await window.say("go [[rm]]");
      const screen = await window.waitFor("Run this command?");
      assert.match(screen, /rm -f a\.txt/);
      assert.match(screen, /Once/);
      assert.match(screen, /No/);
      await window.keys("Down", "Enter");
      await window.waitFor(IDLE);
      assert.ok(!(await lab.exists("project/a.txt")));
    },
  },
  {
    name: "50,000 files: it starts, finds one, and runs a command, in seconds",
    alone: true,
    timeoutS: 180,
    async run(lab) {
      await lab.sh(
        'git init -q; for d in $(seq 1 100); do mkdir -p d$d; done; seq 1 50000 | awk \'{ f = "d" ($1 % 100 + 1) "/f" $1 ".ts"; print "x" > f; close(f) }\'; git add -A; git commit -qm all',
      );
      await lab.model({ work: [bash("echo hi > made.txt"), DONE] });
      const start = performance.now();
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      await window.keys("Enter");
      await window.waitFor("Send a message");
      const started = performance.now() - start;
      await window.type("see @f49999");
      await window.waitFor("f49999.ts");
      await window.keys("C-c");
      const before = performance.now();
      await window.say("go [[work]]");
      await window.waitFor("Work done.", 30);
      const worked = performance.now() - before;
      assert.ok(started < 5_000, `${Math.round(started)} ms to start`);
      assert.ok(worked < 10_000, `${Math.round(worked)} ms for a command`);
    },
  },
];
