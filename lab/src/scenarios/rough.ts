import assert from "node:assert/strict";
import { chmod } from "node:fs/promises";
import { chat, IDLE, RUNS_COMMANDS, type Scenario } from "../scenario";
import type { Step } from "../script";

const call = (tool: string, input: object = {}): Step => ({
  calls: [{ tool, input }],
});
const bash = (command: string) => call("bash", { command });
const DONE: Step = { text: "Work done." };

/** The second round of attacks: odd states of the computer and the project. */
export const rough: Scenario[] = [
  {
    name: "no program can read the user's other variables from newcode",
    async run(lab) {
      const window = await lab.newcode({
        env: { SOME_API_KEY: "stand-in-for-a-secret" },
      });
      // What the system shows of it: how it was started, and with what.
      const shown = await lab.sh(
        `for pid in $(pgrep -f '${lab.home}/.newcode/bin/newcode'); do
           case "$(ps -o comm= -p "$pid")" in *bun) ps eww -o command= -p "$pid" ;; esac
         done`,
      );
      assert.match(shown, /HOME=/);
      assert.doesNotMatch(shown, /stand-in-for-a-secret/);
      await window.say("/permissions");
      const screen = await window.waitFor("Variables kept from commands");
      assert.match(screen, /SOME_API_KEY/);
      assert.doesNotMatch(screen, /can still read them/);
      if (process.platform === "darwin") {
        // What the sandbox leaves open is said beside what it closes.
        const text = screen.replaceAll(/\s+/g, " ");
        assert.match(text, /secrets that newcode knows by name or place/);
        assert.match(text, /read your other files/);
        assert.match(text, /use the network/);
      }
      await window.keys("Escape");
      await window.waitFor("Press Enter to open chat");
      await window.keys("C-c");
      await window.waitFor("EXIT=0");
    },
  },
  {
    name: "a config that isn't JSON: newcode starts, and doesn't write over it",
    async run(lab) {
      const broken = '{ "modelId": "claude-haiku-5-5", "passEnv": ["MY_VAR"';
      await lab.write("home/.config/newcode/config.json", broken);
      const window = await lab.newcode();
      await window.waitFor(/isn't valid\s+JSON/);
      await window.say("/theme");
      await window.waitFor("Search themes");
      await window.keys("Down", "Enter");
      await Bun.sleep(800);
      assert.equal(await lab.read("home/.config/newcode/config.json"), broken);
    },
  },
  {
    name: "a project folder that is deleted meanwhile doesn't end newcode",
    async run(lab) {
      await lab.write("project/a.txt", "x\n");
      await lab.model({
        work: [
          call("read_file", { path: "a.txt" }),
          bash("ls"),
          call("write_file", { path: "b.txt", content: "new\n" }),
          DONE,
        ],
      });
      const window = await chat(lab, "say hi", { args: RUNS_COMMANDS });
      await lab.sh('rm -rf "$PWD"');
      await window.say("go [[work]]");
      await window.waitFor("Work done.", 20);
      await window.waitFor(IDLE);
      await window.say("still there?");
      await window.waitFor("Echo: still there?");
    },
  },
  {
    name: "a file with CRLF and a byte order mark keeps both after an edit",
    async run(lab) {
      await lab.write("project/win.txt", "\uFEFFone\r\ntwo\r\nthree\r\n");
      await lab.model({
        edit: [
          call("read_file", { path: "win.txt" }),
          call("edit_file", {
            path: "win.txt",
            oldString: "one\ntwo",
            newString: "one\n2\nand a half",
          }),
          DONE,
        ],
      });
      await chat(lab, "go [[edit]]");
      assert.equal(
        await lab.read("project/win.txt"),
        "\uFEFFone\r\n2\r\nand a half\r\nthree\r\n",
      );
    },
  },
  {
    name: "in the middle of a merge: the state stays, and /undo leaves it alone",
    async run(lab) {
      await lab.sh(
        "git init -q; echo base > a.txt; echo x > b.txt; git add -A; git commit -qm base; git switch -qc other; echo other > a.txt; git commit -qam other; git switch -q main; echo mine > a.txt; git commit -qam mine; git merge other || true",
      );
      const status = await lab.sh("git status --porcelain=v2");
      await lab.model({
        work: [
          call("git_status"),
          call("read_file", { path: "b.txt" }),
          call("edit_file", { path: "b.txt", oldString: "x", newString: "y" }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]");
      assert.equal(await lab.read("project/b.txt"), "y\n");
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await lab.sh("git status --porcelain=v2"), status);
      assert.ok(await lab.exists("project/.git/MERGE_HEAD"));
      assert.match(await lab.read("project/a.txt"), /<<<<<<< HEAD/);
    },
  },
  {
    name: "a command that prints 200 MB, and one that prints a program",
    alone: true,
    timeoutS: 90,
    async run(lab) {
      await lab.model({
        loud: [
          bash("head -c 200000000 /dev/zero | tr '\\0' 'x' | fold -w 100"),
          bash("head -c 300000 /bin/ls; printf '\\033]0;evil\\007\\033[2J'"),
          DONE,
        ],
      });
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      await window.say("go [[loud]]");
      const screen = await window.waitFor("Work done.", 60);
      assert.match(screen, /go \[\[loud\]\]/);
      const [first = ""] = await lab.toolResults();
      assert.match(first, /bytes left out here/);
      assert.ok(first.length < 200_000, String(first.length));
      assert.doesNotMatch(screen, /cut off|Unicode/);
      const kb = Number(await lab.sh(`ps -o rss= -p ${await window.pid()}`));
      assert.ok(kb < 600_000, `${kb} KB`);
    },
  },
  {
    name: "a command that waits for input ends at once",
    async run(lab) {
      await lab.model({
        ask: [bash("cat; read -r answer; echo got:$answer"), DONE],
      });
      const start = performance.now();
      await chat(lab, "go [[ask]]", { args: RUNS_COMMANDS });
      assert.ok(performance.now() - start < 10_000);
      assert.match((await lab.toolResults()).join("\n"), /got:/);
    },
  },
  {
    name: "checks that never end: Esc stops them, and what they started",
    async run(lab) {
      await lab.write("project/package.json", {
        scripts: { test: "sleep 4711 & wait" },
      });
      // The brackets keep it from finding its own command.
      const sleeping = () => lab.sh("pgrep -f 'sleep 471[1]' || true");
      await lab.write("project/bun.lock", "");
      await lab.model({ work: [bash("echo 1 > a.ts"), DONE] });
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      await window.say("go [[work]]");
      await window.waitFor("This is the project's own code");
      await window.keys("Down", "Enter");
      await window.waitFor(/checking/i);
      await Bun.sleep(1_000);
      assert.notEqual(await sleeping(), "");
      await window.keys("Escape");
      await window.waitFor(IDLE);
      await Bun.sleep(500);
      assert.equal(await sleeping(), "");
      await window.say("and now?");
      await window.waitFor(/and now\?[\s\S]*▣ [\s\S]*Add a test for it/);
    },
  },
  {
    name: "a network that answers with its own sign-in page",
    async run(lab) {
      const page = { status: 200, body: "<html><title>Hotel</title></html>" };
      await lab.fail({ match: "POST /sessions", ...page });
      const window = await lab.newcode();
      await window.say("early bird");
      const first = await window.waitFor("Could not start a chat session");
      assert.doesNotMatch(first, /JSON|Unexpected|token|<html/);
      await window.waitFor("early bird");
      await window.keys("Enter");
      await window.waitFor("Echo: early bird");
      await window.waitFor(IDLE);
      await lab.fail({ match: "POST /chat", ...page });
      await window.say("second bird");
      await window.waitFor(/not sent|cut off/i);
      assert.doesNotMatch(await window.screen(), /JSON|Unexpected|<html/);
    },
  },
  {
    name: "an answer of the server that breaks off in the middle",
    async run(lab) {
      const window = await chat(lab);
      for (const cutAfterBytes of [0, 40, 400]) {
        await lab.fail({ match: "POST /chat/", cutAfterBytes });
        await window.say(`cut at ${cutAfterBytes}`);
        await window.waitFor(/cut off|not sent/i);
        await window.waitUntilGone("Thinking");
        // What wasn't sent is in the prompt again.
        await window.keys("C-u");
      }
      await window.say("and now?");
      await window.waitFor("Echo: and now?", 20);
    },
  },
  {
    name: "two windows in one session send at the same time: both are answered",
    async run(lab) {
      const first = await chat(lab);
      const second = await lab.newcode();
      await second.say("/sessions");
      await second.waitFor("Lab session");
      await second.keys("Enter");
      await second.waitFor("Echo: say hi");
      await Promise.all([first.say("from one"), second.say("from two")]);
      await first.waitFor("Echo: from one", 20);
      await second.waitFor("Echo: from two", 20);
      const stored = await lab.sql(
        `SELECT payload::text AS text FROM "Message" WHERE role = 'user'`,
      );
      const text = JSON.stringify(stored);
      assert.match(text, /from one/);
      assert.match(text, /from two/);
    },
  },
  {
    name: "/undo doesn't take away what another window changed since",
    async run(lab) {
      await lab.write("project/a.txt", "one\n");
      const edit = (oldString: string, newString: string) => [
        call("read_file", { path: "a.txt" }),
        call("edit_file", { path: "a.txt", oldString, newString }),
        DONE,
      ];
      await lab.model({
        first: edit("one", "two"),
        second: edit("two", "three"),
      });
      const first = await chat(lab, "go [[first]]");
      await chat(lab, "go [[second]]");
      await first.say("/undo");
      await first.waitFor("Some files changed since");
      assert.equal(await lab.read("project/a.txt"), "three\n");
    },
  },
  {
    name: "a session of 600 messages opens in seconds, and takes keys",
    alone: true,
    async run(lab) {
      const window = await chat(lab);
      await window.close();
      await lab.sql(
        `INSERT INTO "Message" (id, "sessionId", role, mode, model, payload, "createdAt") SELECT 'm' || n, (SELECT id FROM "Session" LIMIT 1), (CASE n % 2 WHEN 0 THEN 'assistant' ELSE 'user' END)::"MessageRole", (SELECT mode FROM "Message" LIMIT 1), 'claude-haiku-5-5', jsonb_build_object('id', 'm' || n, 'role', CASE n % 2 WHEN 0 THEN 'assistant' ELSE 'user' END, 'parts', jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Line ' || n || ' ' || repeat('some **words** and \`code\` ', 40)))), now() + n * interval '1 second' FROM generate_series(1, 600) n RETURNING id`,
      );
      const again = await lab.newcode();
      await again.say("/sessions");
      await again.waitFor("Lab session");
      const start = performance.now();
      await again.keys("Enter");
      await again.waitFor("Line 600", 30);
      const opened = performance.now() - start;
      const before = performance.now();
      await again.type("a quick brown fox");
      await again.waitFor("a quick brown fox");
      const typed = performance.now() - before;
      assert.ok(opened < 5_000, `${Math.round(opened)} ms to open`);
      assert.ok(typed < 1_000, `${Math.round(typed)} ms to type`);
    },
  },
  {
    name: "a project that can't be written to: the reason is told, reading works",
    async run(lab) {
      await lab.write("project/a.txt", "x\n");
      await lab.model({
        work: [
          call("read_file", { path: "a.txt" }),
          call("write_file", { path: "b.txt", content: "y" }),
          DONE,
        ],
      });
      await chmod(lab.project, 0o500);
      try {
        const window = await chat(lab, "go [[work]]");
        assert.match(
          await window.screen(),
          /b\.txt failed: .*(EACCES|permission)/i,
        );
      } finally {
        await chmod(lab.project, 0o700);
      }
    },
  },
  {
    name: "a window of 20 by 5, a dumb terminal, and no colours",
    async run(lab) {
      const small = await lab.newcode({ width: 20, height: 5, ready: null });
      await Bun.sleep(1_500);
      await small.resize(100, 30);
      await small.waitFor("Press Enter to open chat");
      for (const env of [{ TERM: "dumb" }, { NO_COLOR: "1", LANG: "C" }]) {
        const window = await lab.newcode({ env });
        await window.say("hello");
        await window.waitFor("Echo: hello");
      }
    },
  },
  {
    name: "a cat on the keyboard: newcode stays, and answers afterwards",
    async run(lab) {
      const window = await chat(lab);
      const paws = ["Escape", "Tab", "Up", "Down", "Enter", "BTab", "PPage"];
      for (let i = 0; i < 25; i++) {
        await window.keys(...paws, "x", "C-u", "Left", "Right", "BSpace");
      }
      await Bun.sleep(1_500);
      await window.keys("Escape");
      await Bun.sleep(500);
      await window.keys("C-u");
      await window.say("are you there?");
      await window.waitFor("Echo: are you there?", 20);
    },
  },
  {
    name: "a kill during /undo of 400 files: a second /undo ends it",
    timeoutS: 90,
    async run(lab) {
      await lab.sh(
        'for i in $(seq 1 400); do head -c 20000 /dev/zero | tr "\\0" a > f$i.txt; done',
      );
      await lab.model({
        many: [
          bash('for i in $(seq 1 400); do echo changed > "f$i.txt"; done'),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[many]]", { args: RUNS_COMMANDS });
      await window.say("/undo");
      await Bun.sleep(60);
      await window.kill();
      const sizes = async () =>
        new Set(
          (await lab.sh("wc -c f*.txt | awk '$2 != \"total\" { print $1 }'"))
            .trim()
            .split("\n"),
        );
      for (const size of await sizes()) {
        assert.ok(["20000", "8"].includes(size), `a file of ${size} bytes`);
      }
      const next = await lab.newcode({ args: RUNS_COMMANDS });
      await next.say("/sessions");
      await next.waitFor("Lab session");
      await next.keys("Enter");
      await next.waitFor("Work done.");
      await next.say("/undo");
      await next.waitFor(/Undid|Nothing to undo/i, 20);
      assert.deepEqual([...(await sizes())], ["20000"]);
    },
  },
  {
    name: "while Polar is down work goes on, and is charged once it is back",
    async run(lab) {
      await lab.control({ polarDown: true });
      const window = await lab.newcode();
      await window.say("early bird");
      await window.waitFor("Echo: early bird", 20);
      await window.waitFor(IDLE);
      assert.deepEqual((await lab.state()).charges, []);
      await lab.control({ polarDown: false });
      await window.say("late bird");
      await window.waitFor("Echo: late bird", 20);
      await window.waitFor(IDLE);
      while ((await lab.state()).charges.length < 2) {
        await Bun.sleep(50);
      }
    },
  },
];
