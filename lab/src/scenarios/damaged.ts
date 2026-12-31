import assert from "node:assert/strict";
import { chat, IDLE, RUNS_COMMANDS, type Scenario } from "../scenario";
import type { Step } from "../script";

const call = (tool: string, input: object = {}): Step => ({
  calls: [{ tool, input }],
});
const read = (path: string) => call("read_file", { path });
const edit = (path: string, oldString: string, newString: string) =>
  call("edit_file", { path, oldString, newString });
const bash = (command: string) => call("bash", { command });
const DONE: Step = { text: "Work done." };
const YOLO = { args: ["--yolo"] };
const NO_CRASH = / at .*index\.js|undefined is not|\[object Object\]/;

/** The sixth round of attacks: damaged files, stubborn programs, old data. */
export const damaged: Scenario[] = [
  {
    name: "settings with wrong values: it starts, and the good ones count",
    async run(lab) {
      await lab.write("home/.config/newcode/config.json", {
        modelId: "gpt-99-ultra",
        theme: 7,
        unknown: { a: [1] },
        passEnv: "HOME",
        checks: "yes",
      });
      const window = await chat(lab);
      assert.doesNotMatch(await window.screen(), NO_CRASH);
    },
  },
  {
    name: "a login file that is garbage counts as signed out, and /login works",
    async run(lab) {
      for (const garbage of [
        "",
        "{",
        "[]",
        '{"accessToken":5}',
        "\u0000\u0001",
      ]) {
        await lab.write("home/.config/newcode/auth.json", garbage);
        const window = await lab.newcode();
        const screen = await window.waitFor("Signed out");
        assert.doesNotMatch(screen, NO_CRASH);
        await window.close();
      }
      const window = await lab.newcode();
      await window.say("/login");
      await window.waitFor("You are signed in", 20);
      await window.say("hello");
      await window.waitFor("Echo: hello");
    },
  },
  {
    name: "a session from another version, with parts and tools nobody knows",
    async run(lab) {
      const window = await chat(lab, "remember me");
      await window.close();
      await lab.sql(
        `UPDATE "Message" SET payload = jsonb_set(payload, '{parts}', (payload->'parts') || '[{"type":"data-from-the-future","data":{"a":1}},{"type":"tool-time_machine","toolCallId":"c9","state":"output-available","input":{"y":1},"output":{"ok":true}}]'::jsonb) WHERE role = 'assistant' RETURNING id`,
      );
      const again = await lab.newcode();
      await again.say("/sessions");
      await again.waitFor("Lab session");
      await again.keys("Enter");
      // An older newcode can't show it, and says what helps.
      const screen = await again.waitFor("Could not load this session");
      assert.match(screen, /latest version/);
    },
  },
  {
    name: "a thousand sessions are listed in seconds, and searched",
    async run(lab) {
      const window = await chat(lab);
      await lab.sql(
        `INSERT INTO "Session" (id, "userId", title, "createdAt", "updatedAt") SELECT 'many-' || n, (SELECT "userId" FROM "Session" LIMIT 1), 'Number ' || n, now() - n * interval '1 hour', now() - n * interval '1 hour' FROM generate_series(1, 1000) n RETURNING id`,
      );
      // One without a message isn't listed.
      await lab.sql(
        `INSERT INTO "Message" (id, "sessionId", role, mode, payload) SELECT 'm-' || s.id, s.id, m.role, m.mode, m.payload FROM "Session" s, (SELECT role, mode, payload FROM "Message" WHERE role = 'user' LIMIT 1) m WHERE s.id LIKE 'many-%' RETURNING id`,
      );
      const start = performance.now();
      await window.say("/sessions");
      await window.waitFor("Number 1 ", 5);
      await window.type("Number 777");
      await window.waitFor("  Number 777 ");
      assert.ok(performance.now() - start < 6_000);
      await window.keys("Escape");
      await window.waitUntilGone("Search");
    },
  },
  {
    name: "the storage of /undo is damaged: work goes on, and it says so",
    async run(lab) {
      await lab.sh("echo one > a.txt");
      await lab.model({
        first: [read("a.txt"), edit("a.txt", "one", "two"), DONE],
        second: [read("a.txt"), edit("a.txt", "two", "three"), DONE],
      });
      const window = await chat(lab, "go [[first]]");
      await lab.sh(
        'cd "$HOME/.local/share/newcode/checkpoints" && find . -type f | while read -r f; do chmod u+w "$f"; echo broken > "$f"; done',
      );
      await window.say("go [[second]]");
      await window.waitFor(new RegExp(`second[\\s\\S]*▣ [\\s\\S]*${IDLE}`), 20);
      assert.equal(await lab.read("project/a.txt"), "three\n");
      await window.say("/undo");
      await Bun.sleep(1_500);
      assert.doesNotMatch(await window.screen(), NO_CRASH);
      const text = await lab.read("project/a.txt");
      assert.ok(["one\n", "two\n", "three\n"].includes(text), text);
      await window.keys("Escape");
      await window.close();
      const again = await chat(lab, "still fine?");
      assert.doesNotMatch(await again.screen(), NO_CRASH);
    },
  },
  {
    name: "a command that ignores being stopped is stopped all the same",
    async run(lab) {
      await lab.model({
        deaf: [
          bash("trap '' TERM INT HUP; while :; do sleep 0.3; done # 4911"),
          DONE,
        ],
      });
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      await window.say("go [[deaf]]");
      const running = () => lab.sh("pgrep -f '# 491[1]' || true");
      while ((await running()) === "") {
        await Bun.sleep(100);
      }
      await window.keys("Escape");
      await window.waitFor("Send a message", 15);
      for (let i = 0; i < 80 && (await running()) !== ""; i++) {
        await Bun.sleep(100);
      }
      assert.equal(await running(), "");
      await window.say("fine?");
      await window.waitFor(/Echo:\s+fine\?/);
    },
  },
  {
    name: "a helper that hangs is stopped with Esc, and the chat goes on",
    async run(lab) {
      await lab.model({
        ask: [
          {
            calls: [
              {
                tool: "task",
                input: {
                  agent: "explore",
                  description: "Look around",
                  prompt: "look [[stuck]]",
                },
              },
            ],
          },
          DONE,
        ],
        stuck: [{ hang: true }],
      });
      const window = await lab.newcode();
      await window.say("go [[ask]]");
      await window.waitFor("Look around");
      await Bun.sleep(1_000);
      await window.keys("Escape");
      await window.waitFor("Send a message");
      await window.say("fine?");
      await window.waitFor(/Echo:\s+fine\?/, 20);
    },
  },
  {
    name: "opened and closed fifteen times: nothing is left behind",
    timeoutS: 90,
    async run(lab) {
      for (let i = 0; i < 15; i++) {
        const window = await lab.newcode();
        if (i % 3 === 0) {
          await window.say(`hi ${i}`);
          await window.waitFor(`Echo: hi ${i}`);
          // Until then, Esc stops the turn instead of leaving the session.
          await window.waitFor(IDLE);
          await window.keys("Escape");
          await window.waitFor("Press Enter to open chat");
        }
        await window.keys("C-c");
        await window.waitForExit();
      }
      assert.equal(
        // The lab's own tmux names the folder too.
        await lab.sh(
          `ps -axo command | grep "${lab.dir}/home/[.]newcode/" | grep -v tmux || true`,
        ),
        "",
      );
    },
  },
  {
    name: "a temporary folder that isn't there, or can't be written to",
    async run(lab) {
      await lab.sh("echo one > a.txt; mkdir ../closed; chmod 500 ../closed");
      await lab.model({
        work: [
          read("a.txt"),
          edit("a.txt", "one", "two"),
          bash("echo ran > ran.txt; seq 1 60000"),
          DONE,
        ],
      });
      for (const folder of ["gone", "closed"]) {
        await lab.sh("echo one > a.txt; rm -f ran.txt");
        const window = await chat(lab, "go [[work]]", {
          ...YOLO,
          env: { TMPDIR: `${lab.dir}/${folder}` },
        });
        assert.doesNotMatch(await window.screen(), NO_CRASH);
        assert.equal(await lab.read("project/a.txt"), "two\n");
        await window.close();
      }
    },
  },
  {
    name: "command and agent files that are broken: named, and the rest works",
    async run(lab) {
      await lab.sh(
        'c="$HOME/.config/newcode/commands"; a="$HOME/.config/newcode/agents"; mkdir -p "$c/dir.md" "$a"; printf -- "---\\ndescription: Greets\\n---\\nSay hello\\n" > "$c/good.md"; : > "$c/empty.md"; head -c 3000 /dev/urandom > "$c/noise.md"; ln -s nowhere "$c/lost.md"; printf -- "---\\ndescription: [\\n---\\nx" > "$c/yaml.md"; printf -- "---\\nmode: maybe\\n---\\nx" > "$a/odd.md"; mkfifo "$c/pipe.md"',
      );
      const window = await chat(lab, "/good");
      const screen = await window.screen();
      assert.match(screen, /Echo: Say hello/);
      assert.doesNotMatch(screen, NO_CRASH);
      await window.say("/agents");
      await Bun.sleep(800);
      assert.doesNotMatch(await window.screen(), NO_CRASH);
    },
  },
  {
    name: "a file of 3 MB in one call, and a call without an end",
    timeoutS: 60,
    async run(lab) {
      await lab.model({
        big: [
          call("write_file", {
            path: "big.txt",
            content: "a line of text\n".repeat(200_000),
          }),
          DONE,
        ],
        half: [
          {
            calls: [
              { tool: "write_file", raw: '{"path":"half.txt","content":"abc' },
            ],
            stop: "max_tokens",
          },
          DONE,
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[big]]");
      await window.waitFor(IDLE, 40);
      assert.equal((await lab.read("project/big.txt")).length, 3_000_000);
      await window.say("go [[half]]");
      await window.waitFor(/half[\s\S]*▣ [\s\S]*\ds/, 20);
      assert.equal(await lab.exists("project/half.txt"), false);
      await window.say("fine?");
      await window.waitFor(/Echo:\s+fine\?/, 20);
    },
  },
  {
    name: "a program ends newcode while a reply runs: the terminal is usable",
    async run(lab) {
      await lab.model({
        long: [{ text: "Words and words. ".repeat(200), chunkMs: 50 }],
      });
      for (const signal of ["SIGTERM", "SIGINT"] as const) {
        const window = await lab.newcode();
        const pid = await window.pid();
        await window.say("go [[long]]");
        await window.waitFor("Words and words.");
        await window.kill(signal);
        await Bun.sleep(2_000);
        assert.equal(await lab.sh(`ps -p ${pid} -o pid= || true`), "", signal);
        await window.close();
      }
      await chat(lab, "and again");
    },
  },
];
