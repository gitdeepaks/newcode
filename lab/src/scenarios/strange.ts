import assert from "node:assert/strict";
import { chat, IDLE, RUNS_COMMANDS, type Scenario } from "../scenario";
import type { Step } from "../script";

const call = (tool: string, input: object = {}): Step => ({
  calls: [{ tool, input }],
});
const bash = (command: string) => call("bash", { command });
const DONE: Step = { text: "Work done." };

/** The third round of attacks: strange places, projects and endings. */
export const strange: Scenario[] = [
  {
    name: "a closed terminal window ends newcode, and the command it ran",
    async run(lab) {
      await lab.model({ slow: [bash("sleep 4811 & sleep 4811"), DONE] });
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      const sleeping = () => lab.sh("pgrep -f 'sleep 481[1]$' || true");
      const pid = await window.pid();
      await window.say("go [[slow]]");
      while ((await sleeping()) === "") {
        await Bun.sleep(100);
      }
      await window.kill("SIGHUP");
      await Bun.sleep(2_500);
      assert.equal(await sleeping(), "");
      assert.equal(await lab.sh(`ps -p ${pid} -o pid= || true`), "");
    },
  },
  {
    name: "a computer that slept during a reply: it ends, and the next one works",
    timeoutS: 60,
    async run(lab) {
      await lab.model({
        long: [{ text: "A line of the reply. ".repeat(40), chunkMs: 100 }],
      });
      const window = await lab.newcode();
      const pid = await window.pid();
      await window.say("go [[long]]");
      await window.waitFor("A line of the reply.");
      await lab.sh(`kill -STOP ${pid}`);
      await Bun.sleep(6_000);
      await lab.sh(`kill -CONT ${pid}`);
      await window.waitFor(IDLE, 30);
      await window.say("awake?");
      await window.waitFor("Echo: awake?");
    },
  },
  {
    name: "without git on the computer newcode works, and says what is missing",
    async run(lab) {
      await lab.write("project/a.txt", "one\n");
      await lab.model({
        work: [
          call("git_status"),
          call("read_file", { path: "a.txt" }),
          call("edit_file", {
            path: "a.txt",
            oldString: "one",
            newString: "2",
          }),
          DONE,
        ],
      });
      // Only what newcode needs, and no git.
      await lab.sh(
        'mkdir -p ../nogit; for p in bun bash sh ls cat env tmux ps sed uname; do f=$(command -v $p) && ln -sf "$f" ../nogit/$p; done',
      );
      const window = await lab.newcode({
        env: { PATH: `${lab.dir}/nogit` },
      });
      await window.say("go [[work]]");
      await window.waitFor("Work done.", 20);
      assert.equal(await lab.read("project/a.txt"), "2\n");
      await window.waitFor(IDLE);
      await window.say("/undo");
      const screen = await window.waitFor(/git/i);
      assert.doesNotMatch(screen, /posix_spawn|ENOENT.*at /);
    },
  },
  {
    name: "started in / and in /usr it is ready in seconds, and answers",
    alone: true,
    timeoutS: 90,
    async run(lab) {
      for (const cwd of ["/", "/usr"]) {
        const start = performance.now();
        const window = await lab.newcode({ cwd });
        await window.type("see @pyth");
        await Bun.sleep(1_500);
        await window.keys("C-c");
        await window.say("hello");
        await window.waitFor("Echo: hello", 20);
        const ms = Math.round(performance.now() - start);
        assert.ok(ms < 20_000, `${ms} ms in ${cwd}`);
        await window.close();
      }
    },
  },
  {
    name: "instructions of the project that are huge, a folder, or unreadable",
    async run(lab) {
      await lab.write("project/AGENTS.md", `${"Rule 😀. ".repeat(600_000)}`);
      await lab.sh("mkdir CLAUDE.md; echo '{ broken' > package.json");
      await chat(lab, "first");
      await lab.sh(
        "rm AGENTS.md; echo secret > AGENTS.md; chmod 000 AGENTS.md",
      );
      await chat(lab, "second");
      await lab.sh(
        "chmod 644 AGENTS.md; rm AGENTS.md; ln -s AGENTS.md AGENTS.md",
      );
      await chat(lab, "third");
      await lab.sh("rm AGENTS.md; head -c 5000 /dev/urandom > AGENTS.md");
      await chat(lab, "fourth");
    },
  },
  {
    name: "links in a circle don't make a search or @ go round",
    async run(lab) {
      await lab.sh(
        "mkdir -p a/b; ln -s .. a/b/up; ln -s ../.. a/b/top; ln -s self self; echo kiwi > a/b/fruit.txt",
      );
      await lab.model({
        look: [
          call("grep", { pattern: "kiwi" }),
          call("glob", { pattern: "**/*.txt" }),
          call("list_directory", { path: ".", recursive: true }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[look]]");
      const results = (await lab.toolResults()).join("\n");
      assert.match(results, /fruit\.txt/);
      assert.ok(results.length < 20_000, String(results.length));
      await window.type("@fruit");
      await window.waitFor("a/b/fruit.txt");
    },
  },
  {
    name: "in a git worktree, a commit and /undo work and the main one stays",
    async run(lab) {
      await lab.sh(
        "git init -q main; cd main; echo one > a.txt; git add -A; git commit -qm first; git worktree add -q ../side -b side",
      );
      await lab.model({
        work: [
          call("read_file", { path: "a.txt" }),
          call("edit_file", {
            path: "a.txt",
            oldString: "one",
            newString: "2",
          }),
          call("git_commit", {
            message: 'Say "two"\n\n- किया 😀',
            files: ["a.txt"],
          }),
          call("read_file", { path: "a.txt" }),
          call("edit_file", { path: "a.txt", oldString: "2", newString: "3" }),
          DONE,
        ],
      });
      const window = await lab.newcode({
        cwd: `${lab.project}/side`,
        args: ["--yolo"],
      });
      await window.say("go [[work]]");
      await window.waitFor("Work done.", 20);
      await window.waitFor(IDLE);
      assert.equal(
        await lab.sh("cd side; git log -1 --format=%B"),
        'Say "two"\n\n- किया 😀\n\n',
      );
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await lab.read("project/side/a.txt"), "one\n");
      assert.equal(await lab.read("project/main/a.txt"), "one\n");
    },
  },
  {
    name: "a commit that can't be signed says why, and leaves the files staged",
    async run(lab) {
      await lab.sh(
        "git init -q; echo one > a.txt; git config commit.gpgsign true; git config gpg.format ssh; git config user.signingkey /nowhere/key.pub",
      );
      await lab.model({
        work: [
          call("git_commit", { message: "Add it", files: ["a.txt"] }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]", { args: ["--yolo"] });
      const screen = await window.screen();
      assert.match(screen, /committing Add it: failed: /);
      assert.match(await lab.sh("git status --porcelain"), /^A {2}a\.txt/);
    },
  },
  {
    name: "a session deleted in another window: a message says so, and is kept",
    async run(lab) {
      const window = await chat(lab);
      await lab.sql(`UPDATE "Session" SET "deletedAt" = now() RETURNING id`);
      await window.say("anyone here?");
      const screen = await window.waitFor(/not sent|not found|gone|deleted/i);
      assert.doesNotMatch(screen, /\{"error/);
      await window.waitFor("│ anyone here?");
    },
  },
  {
    name: "a provider that is busy, refuses the login, or finds it too long",
    timeoutS: 90,
    async run(lab) {
      const window = await chat(lab);
      for (const [status, said] of [
        [429, /limit|busy|wait/i],
        [529, /overloaded|busy/i],
        [401, /provider|server/i],
      ] as const) {
        await lab.model({ no: [{ status, loop: true }] });
        await window.say(`go [[no]] ${status}`);
        const screen = await window.waitFor(said, 60);
        assert.doesNotMatch(screen, /\{"|stack|undefined/);
        await window.waitUntilGone("Thinking", 60);
        await Bun.sleep(300);
        await window.keys("C-u");
        await Bun.sleep(4_500);
      }
      await window.say("and now?");
      await window.waitFor("Echo: and now?");
    },
  },
  {
    name: "a reply of 20,000 characters without a break, and odd Markdown",
    async run(lab) {
      await lab.model({
        wide: [{ text: "x".repeat(20_000) }],
        odd: [
          {
            text: `| a | b |\n|---|\n| ${"wide ".repeat(60)} |\n\n\`\`\`\`ts\nconst a = \`\`\`;\n\n# ${"#".repeat(50)}\n\n<script>alert(1)</script>\n\n${"> ".repeat(80)}deep\n\n${"- ".repeat(60)}list\n\n[link](\u001b[31mred) **never closed _and _so *on\n\nThe end.`,
          },
        ],
      });
      const window = await chat(lab, "go [[wide]]");
      await window.say("go [[odd]]");
      await window.waitFor("The end.");
      await window.say("fine?");
      await window.waitFor("Echo: fine?");
    },
  },
  {
    name: "a window that is resized all the time while a reply comes",
    timeoutS: 60,
    async run(lab) {
      await lab.model({
        long: [
          {
            text: "Some **bold** words\n\n- and a list\n".repeat(80),
            chunkMs: 20,
          },
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[long]]");
      for (let i = 0; i < 40; i++) {
        await window.resize(30 + ((i * 37) % 170), 8 + ((i * 13) % 50));
        await Bun.sleep(40);
      }
      await window.resize(110, 35);
      await window.waitFor(IDLE, 30);
      await window.say("fine?");
      await window.waitFor("Echo: fine?");
    },
  },
  {
    name: "without a terminal it says so, and ends",
    async run(lab) {
      const newcode = '"$HOME/.newcode/bin/newcode"';
      for (const run of [
        `echo hi | ${newcode}`,
        `${newcode} < /dev/null > out.txt 2>&1`,
        `${newcode} --nope`,
      ]) {
        const said = await lab.sh(
          `(${run}) > said.txt 2>&1 & pid=$!; for i in $(seq 1 50); do kill -0 $pid 2>/dev/null || break; sleep 0.1; done; if kill -0 $pid 2>/dev/null; then kill -9 $pid; echo HANGS; fi; cat said.txt out.txt 2>/dev/null | head -c 600`,
        );
        assert.doesNotMatch(said, /HANGS| at .*index\.js/);
        assert.match(said, /needs a terminal|Unknown option/);
      }
    },
  },
  {
    name: "a script keeps its x, a link stays a link, and both come back",
    async run(lab) {
      await lab.sh(
        "printf '#!/bin/sh\\necho one' > run.sh; chmod 755 run.sh; echo real > real.txt; ln -s real.txt link.txt; mkdir -p d; echo x > d/only.txt",
      );
      await lab.model({
        work: [
          call("read_file", { path: "run.sh" }),
          call("edit_file", {
            path: "run.sh",
            oldString: "one",
            newString: "2",
          }),
          call("read_file", { path: "link.txt" }),
          call("edit_file", {
            path: "link.txt",
            oldString: "real",
            newString: "new",
          }),
          call("read_file", { path: "d/only.txt" }),
          call("delete_file", { path: "d/only.txt" }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]");
      const look = () =>
        lab.sh(
          "ls -l run.sh | cut -c1-10; ./run.sh; readlink link.txt; cat real.txt; ls d",
        );
      assert.equal(await look(), "-rwxr-xr-x\n2\nreal.txt\nnew\n");
      await window.say("/undo");
      await window.waitFor("Undid");
      assert.equal(await look(), "-rwxr-xr-x\none\nreal.txt\nreal\nonly.txt\n");
    },
  },
  {
    name: "commands with progress bars, colours, wide letters and a pager",
    async run(lab) {
      await lab.model({
        bars: [
          bash(
            "for i in $(seq 1 300); do printf '\\r%s%% done' $i; done; echo",
          ),
          bash(
            "printf '\\033[1;31mred\\033[0m \\033[2J\\033[H 你好 👩‍👩‍👧‍👦\\n'",
          ),
          bash(
            "git init -q; git commit -q --allow-empty -m one; git log; man ls | head -3; echo x | less",
          ),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[bars]]", { args: ["--yolo"] });
      const screen = await window.screen();
      assert.match(screen, /go \[\[bars\]\]/);
      assert.match((await lab.toolResults()).join("\n"), /300% done/);
    },
  },
];
