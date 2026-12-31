import assert from "node:assert/strict";
import { chat, IDLE, type Scenario } from "../scenario";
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

/** The fifth round of attacks: `/undo`, and what happens at the same time. */
export const undo: Scenario[] = [
  {
    name: "/undo five turns back and /redo all of them: every state is exact",
    timeoutS: 60,
    async run(lab) {
      await lab.write("project/n.txt", "0\n");
      await lab.model(
        Object.fromEntries(
          [1, 2, 3, 4, 5].map((n) => [
            `t${n}`,
            [
              read("n.txt"),
              edit("n.txt", `${n - 1}`, `${n}`),
              call("write_file", { path: `f${n}.txt`, content: `${n}\n` }),
              DONE,
            ],
          ]),
        ),
      );
      const window = await chat(lab, "go [[t1]]");
      for (const n of [2, 3, 4, 5]) {
        await window.say(`go [[t${n}]]`);
        await window.waitFor(
          new RegExp(`t${n}\\]\\][\\s\\S]*▣ [\\s\\S]*${IDLE}`),
        );
      }
      const state = () =>
        lab.sh("cat n.txt; ls f*.txt 2>/dev/null | wc -l | tr -d ' '");
      for (const n of [5, 4, 3, 2, 1]) {
        await window.say("/undo");
        await window.waitFor(`from "go [[t${n}]]"`);
        assert.equal(await state(), `${n - 1}\n${n - 1}\n`);
      }
      for (const n of [1, 2, 3, 4, 5]) {
        await window.say("/redo");
        while ((await state()) !== `${n}\n${n}\n`) {
          await Bun.sleep(50);
        }
        await Bun.sleep(300);
      }
    },
  },
  {
    name: "a command that moves, deletes and changes rights: /undo brings all back",
    async run(lab) {
      await lab.sh(
        "git init -q; mkdir -p src/a src/b; echo 1 > src/a/one.txt; echo 2 > src/b/two.txt; printf '\\000\\001\\377' > bin.dat; ln -s src/a/one.txt link; printf '#!/bin/sh\\n' > run.sh; chmod 755 run.sh; git add -A; git commit -qm first; echo dirty >> src/a/one.txt; echo loose > loose.txt",
      );
      const look = () =>
        lab.sh(
          "find . -path ./.git -prune -o -type f -print | sort | while read -r f; do printf '%s ' \"$f\"; ls -l \"$f\" | cut -c1-10 | tr '\\n' ' '; git hash-object \"$f\"; done; readlink link; git status --porcelain",
        );
      const before = await look();
      await lab.model({
        mess: [
          bash(
            "mv src/a lib; rm -r src/b bin.dat link; chmod 644 run.sh; mkdir run.d; echo x > run.d/x; rm loose.txt; mkdir loose.txt; echo in > loose.txt/in",
          ),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[mess]]", YOLO);
      assert.notEqual(await look(), before);
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await look(), before);
    },
  },
  {
    name: "a command that commits, switches and resets: /undo leaves git alone",
    async run(lab) {
      await lab.sh(
        "git init -q -b main; echo one > a.txt; git add -A; git commit -qm first",
      );
      await lab.model({
        work: [
          bash(
            "echo two > a.txt; git commit -qam two; git switch -qc side; echo three > a.txt",
          ),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]", YOLO);
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await lab.read("project/a.txt"), "one\n");
      assert.equal(
        await lab.sh("git branch --show-current; git log --format=%s"),
        "side\ntwo\nfirst\n",
      );
    },
  },
  {
    name: "what the user saves between two turns survives /undo of both",
    async run(lab) {
      await lab.sh("echo one > a.txt; echo mine > user.txt");
      await lab.model({
        first: [read("a.txt"), edit("a.txt", "one", "two"), DONE],
        second: [read("a.txt"), edit("a.txt", "two", "three"), DONE],
      });
      const window = await chat(lab, "go [[first]]");
      await lab.sh("echo more >> user.txt; echo new > user-new.txt");
      await window.say("go [[second]]");
      await window.waitFor(new RegExp(`second[\\s\\S]*▣ [\\s\\S]*${IDLE}`));
      for (const turn of ["second", "first"]) {
        await window.say("/undo");
        await window.waitFor(`from "go [[${turn}]]"`);
      }
      assert.equal(
        await lab.sh("cat a.txt user.txt user-new.txt"),
        "one\nmine\nmore\nnew\n",
      );
    },
  },
  {
    name: "a dev server that writes all the time costs no turn its undo",
    timeoutS: 60,
    async run(lab) {
      await lab.sh(
        "git init -q; echo one > a.txt; echo 'out/' > .gitignore; mkdir out",
      );
      const writer = lab.sh(
        "for i in $(seq 1 400); do echo $i > .tmp-$i; mv .tmp-$i out/latest; echo $i > cache-$((i % 5)).tmp; rm -f cache-*.tmp; sleep 0.01; done",
      );
      await lab.model({
        work: [
          read("a.txt"),
          edit("a.txt", "one", "two"),
          edit("a.txt", "two", "three"),
          call("write_file", { path: "b.txt", content: "b\n" }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]");
      assert.doesNotMatch(await window.screen(), /may miss changes/);
      await writer;
      await window.say("/undo");
      await window.waitFor("Undid 2 file changes");
      assert.equal(await lab.sh("cat a.txt; ls"), "one\na.txt\nout\n");
    },
  },
  {
    name: "/undo while a background command still runs",
    async run(lab) {
      await lab.sh("echo one > a.txt");
      await lab.model({
        work: [
          call("bash", {
            command: "while :; do date > beat.txt; sleep 0.2; done",
            runInBackground: true,
          }),
          read("a.txt"),
          edit("a.txt", "one", "two"),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]", YOLO);
      await window.say("/undo");
      const screen = await window.waitFor(/Undid|Some files changed since/);
      // It asks first if it sees that the file has changed again.
      if (screen.includes("Some files changed since")) {
        await Bun.sleep(700);
        await window.keys("Enter");
        await Bun.sleep(700);
      }
      assert.equal(await lab.read("project/a.txt"), "one\n");
    },
  },
  {
    name: "Esc in the middle of a turn, then /undo: what was done comes back",
    async run(lab) {
      await lab.sh("echo one > a.txt; echo one > b.txt");
      await lab.model({
        work: [
          read("a.txt"),
          edit("a.txt", "one", "two"),
          bash("echo two > b.txt; sleep 30; echo three > b.txt"),
          DONE,
        ],
      });
      const window = await lab.newcode(YOLO);
      await window.say("go [[work]]");
      while ((await lab.read("project/b.txt")) !== "two\n") {
        await Bun.sleep(50);
      }
      await window.keys("Escape");
      await window.waitFor(/stopped/i);
      await window.waitFor("Send a message");
      await window.say("/undo");
      await window.waitFor("Undid 2 file changes");
      assert.equal(await lab.sh("cat a.txt b.txt"), "one\none\n");
    },
  },
  {
    name: "/fork, then /undo in the copy: it takes back only its own work",
    async run(lab) {
      await lab.sh("echo one > a.txt");
      await lab.model({
        first: [read("a.txt"), edit("a.txt", "one", "two"), DONE],
        second: [read("a.txt"), edit("a.txt", "two", "three"), DONE],
      });
      const window = await chat(lab, "go [[first]]");
      await window.say("/fork");
      await window.waitFor("Fork from a message");
      await window.keys("Enter");
      await window.waitUntilGone("Fork from a message");
      await Bun.sleep(700);
      await window.say("go [[second]]");
      await window.waitFor(new RegExp(`second[\\s\\S]*▣ [\\s\\S]*${IDLE}`));
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await lab.read("project/a.txt"), "two\n");
    },
  },
  {
    name: "a 30 MB file and an ignored .env that the agent changed come back",
    async run(lab) {
      await lab.sh(
        "git init -q; echo .env > .gitignore; echo FAKE=1 > .env; head -c 30000000 /dev/zero > big.bin; git add .gitignore; git commit -qm one",
      );
      await lab.model({
        work: [
          bash("echo FAKE=2 > .env; echo x >> big.bin; echo y > c.txt"),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]", YOLO);
      await window.say("/undo");
      await window.waitFor(/Undid/);
      assert.equal(await lab.sh("cat .env; ls"), "FAKE=1\nbig.bin\n");
      // Too big to record: it says so instead of nothing.
      assert.match(await window.screen(), /big\.bin/);
    },
  },
  {
    name: "two messages in one moment from two windows of two sessions: each its own answer",
    async run(lab) {
      const windows = await Promise.all([1, 2, 3].map(() => lab.newcode()));
      await Promise.all(windows.map((w, i) => w.say(`I am window ${i}`)));
      for (const [i, w] of windows.entries()) {
        await w.waitFor(`Echo: I am window ${i}`, 20);
      }
      assert.equal((await lab.sql(`SELECT id FROM "Session"`)).length, 3);
    },
  },
  {
    name: "a session opened in a second window while its reply runs in the first",
    async run(lab) {
      await lab.model({
        long: [{ text: "Slow words here. ".repeat(60), chunkMs: 60 }],
      });
      const first = await chat(lab, "start");
      await first.say("go [[long]]");
      await first.waitFor("Slow words here.");
      const second = await lab.newcode();
      await second.say("/sessions");
      await second.waitFor("Lab session");
      await second.keys("Enter");
      await second.waitFor("Echo: start");
      await first.waitFor(new RegExp(`Slow[\\s\\S]*▣ [\\s\\S]*${IDLE}`), 30);
      await second.say("and from here");
      await second.waitFor("Part of this session is missing here", 20);
    },
  },
  {
    name: "Esc at any moment of a reply is no message that is missing",
    timeoutS: 60,
    async run(lab) {
      await lab.model({
        slow: [{ text: "Slow words. ".repeat(80), delayMs: 120, chunkMs: 15 }],
      });
      const window = await lab.newcode();
      for (let i = 0; i < 14; i++) {
        await window.say(`go ${i} [[slow]]`);
        await window.waitFor(`go ${i} `);
        await Bun.sleep(i * 25);
        await window.keys("Escape");
        await window.waitUntilGone("Thinking");
        await Bun.sleep(250);
        const screen = await window.screen();
        assert.doesNotMatch(screen, /is missing here/, `after ${i * 25} ms`);
        if (screen.includes("Press Enter to open chat")) {
          throw new Error(`Esc left the session after ${i * 25} ms`);
        }
        // What was stopped before its first word is in the prompt again.
        await window.keys("C-u");
      }
      await window.say("fine?");
      await window.waitFor("Echo: fine?");
      assert.doesNotMatch(await window.screen(), /is missing here/);
    },
  },
  {
    name: "the disk's rights change in the middle: a refused write says why",
    async run(lab) {
      await lab.sh("mkdir d; echo one > d/a.txt; echo one > b.txt");
      await lab.model({
        work: [
          read("d/a.txt"),
          read("b.txt"),
          bash("chmod 400 d/a.txt b.txt; chmod 500 d"),
          edit("d/a.txt", "one", "two"),
          edit("b.txt", "one", "two"),
          DONE,
        ],
      });
      try {
        const window = await chat(lab, "go [[work]]", YOLO);
        assert.equal(await lab.read("project/d/a.txt"), "one\n");
        assert.match(await window.screen(), /failed: /);
        await window.say("/undo");
        await Bun.sleep(1_000);
        assert.doesNotMatch(await window.screen(), / at .*index\.js/);
      } finally {
        await lab.sh("chmod 700 d; chmod 600 d/a.txt b.txt");
      }
    },
  },
];
