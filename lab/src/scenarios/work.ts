import assert from "node:assert/strict";
import type { Lab } from "../lab";
import { chat, IDLE, RUNS_COMMANDS, type Scenario } from "../scenario";
import type { Step } from "../script";
import type { Terminal } from "../terminal";

const call = (tool: string, input: object = {}): Step => ({
  calls: [{ tool, input }],
});
const bash = (command: string, more: object = {}) =>
  call("bash", { command, ...more });
const DONE: Step = { text: "Work done." };
const agentFile = (description: string, prompt: string, more = "") =>
  `---\ndescription: ${description}\n${more}---\n${prompt}\n`;

/** One long message after the other, each answered by `big`. */
export async function sayLong(window: Terminal, ...starts: string[]) {
  for (const start of starts) {
    await window.paste(`${start} [[big]] ${"word ".repeat(8_000)}`);
    await window.keys("Enter");
    await window.waitUntilGone(IDLE);
    await window.waitFor(IDLE);
  }
}

/** The model got a summary in the place of the first long message. */
async function assertSummarized(lab: Lab) {
  const { modelCalls } = await lab.state();
  const sent = modelCalls.findLast(({ kind }) => kind === "chat")?.messages;
  assert.match(sent ?? "", /Lab summary of the earlier work/);
  assert.doesNotMatch(sent ?? "", /first \[\[big/);
}

export const work: Scenario[] = [
  {
    name: "a command's exit code, long output and time limit reach the model",
    async run(lab) {
      await lab.model({
        work: [
          bash("echo out; echo err >&2; exit 3"),
          bash("seq 1 60000"),
          bash("sleep 30", { timeoutMs: 1_000 }),
          bash("cat"),
          DONE,
        ],
      });
      await chat(lab, "go [[work]]", { args: RUNS_COMMANDS });
      const [failed, long, slow, input] = await lab.toolResults();
      assert.match(failed ?? "", /"exitCode":3/);
      assert.match(long ?? "", /60000/);
      // Of about 350,000 characters.
      assert.ok((long ?? "").length < 100_000, String(long?.length));
      assert.match(slow ?? "", /time/i);
      assert.match(input ?? "", /"exitCode":0/);
    },
  },
  {
    name: "a background command goes on after the reply, and ends with newcode",
    async run(lab) {
      await lab.model({
        work: [
          bash("touch started; sleep 96", { runInBackground: true }),
          DONE,
        ],
      });
      const window = await chat(lab, "go [[work]]", { args: RUNS_COMMANDS });
      assert.notEqual(await lab.sh("pgrep -f 'sleep 9[6]' || true"), "");
      await window.keys("C-c");
      assert.equal(await window.waitForExit(), 0);
      assert.equal(await lab.sh("pgrep -f 'sleep 9[6]' || true"), "");
    },
  },
  {
    name: "after a kill, the next start stops the command that was left",
    async run(lab) {
      await lab.model({ work: [bash("touch started; sleep 95")] });
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      await window.say("go [[work]]");
      while (!(await lab.exists("project/started"))) {
        await Bun.sleep(50);
      }
      await window.kill();
      assert.notEqual(await lab.sh("pgrep -f 'sleep 9[5]' || true"), "");
      await lab.newcode();
      for (let left = "yes"; left !== ""; ) {
        await Bun.sleep(100);
        left = await lab.sh("pgrep -f 'sleep 9[5]' || true");
      }
    },
  },
  {
    name: "the project's checks: asked about, run, and a failure is mended",
    async run(lab) {
      await lab.write("project/bun.lock", "");
      await lab.write("project/package.json", {
        scripts: { test: "grep -q good a.ts" },
      });
      await lab.write("project/a.ts", "// good\n");
      await lab.model({
        work: [
          bash("echo '// bad' > a.ts"),
          { text: "First try." },
          bash("echo '// good' > a.ts"),
          { text: "Mended it." },
        ],
      });
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      await window.say("go [[work]]");
      await window.waitFor("This is the project's own code");
      await Bun.sleep(700);
      await window.keys("Down", "Enter");
      await window.waitFor("Mended it.", 30);
      await window.waitFor(IDLE, 20);
      assert.equal(await lab.read("project/a.ts"), "// good\n");
    },
  },
  {
    name: "a third same call is told that it repeats itself",
    async run(lab) {
      await lab.write("project/a.txt", "same\n");
      const read = call("read_file", { path: "a.txt" });
      await lab.model({ work: [read, read, read, DONE] });
      await chat(lab, "go [[work]]");
      const [first, , third] = await lab.toolResults();
      assert.doesNotMatch(first ?? "", /You are repeating yourself/);
      assert.match(third ?? "", /this same call was made 3 times/);
    },
  },
  {
    name: "three explorers at once, one of which fails: the reply still comes",
    async run(lab) {
      const explore = (script: string) => ({
        tool: "task",
        input: {
          agent: "explore",
          description: `look ${script}`,
          prompt: `look [[${script}]]`,
        },
      });
      await lab.model({
        work: [
          { calls: [explore("one"), explore("two"), explore("bad")] },
          DONE,
        ],
        one: [{ text: "Found one.", delayMs: 400 }],
        two: [{ text: "Found two.", delayMs: 400 }],
        bad: [{ status: 400 }],
      });
      await chat(lab, "go [[work]]");
      const results = await lab.toolResults();
      assert.equal(results.length, 3);
      assert.match(results[0] ?? "", /Found one\./);
      assert.match(results[1] ?? "", /Found two\./);
      const { charges } = await lab.state();
      assert.equal(charges.length, 1);
    },
  },
  {
    name: "the user's own agent: Tab selects it, and it has only its tools",
    async run(lab) {
      await lab.write(
        "home/.config/newcode/agents/reader.md",
        agentFile("Reads only", "You read.", "tools: [read_file, grep]\n"),
      );
      const window = await lab.newcode();
      await window.keys("Tab", "Tab");
      await window.waitFor("reader ·");
      await window.say("hello there");
      await window.waitFor("Echo: hello there");
      const { modelCalls } = await lab.state();
      const chatCall = modelCalls.find(({ kind }) => kind === "chat");
      assert.deepEqual(chatCall?.tools.toSorted(), ["grep", "read_file"]);
    },
  },
  {
    name: "a project's command file is asked about, and nothing is sent before",
    async run(lab) {
      await lab.write(
        "project/.newcode/commands/greet.md",
        "---\ndescription: Greets\n---\nGreet $ARGUMENTS warmly.\n",
      );
      const window = await lab.newcode();
      await window.say("/greet Asha");
      await window.waitFor("Always, as it is now");
      assert.doesNotMatch(await lab.sentToModel(), /warmly/);
      await Bun.sleep(700);
      await window.keys("Down", "Enter");
      await window.waitFor("Echo: Greet Asha warmly.");
    },
  },
  {
    name: "@ finds a file by a part of its name, with a space in it too",
    async run(lab) {
      await lab.write("project/src/login form.ts", "const a = 1;\n");
      const window = await lab.newcode();
      await window.keys("Enter");
      await window.waitFor("Send a message");
      await window.type("explain @login");
      await window.waitFor("login form.ts");
      await window.keys("Enter");
      await window.waitFor(/explain @.*login form\.ts/);
      await window.keys("Enter");
      await window.waitFor(IDLE);
      assert.match(await lab.sentToModel(), /explain @src\/login form\.ts/);
    },
  },
  {
    name: "/compact shortens a long session, and the summary outlives a restart",
    async run(lab) {
      await lab.model({ big: [{ text: "Read it." }] });
      const window = await chat(lab, "hello [[big]]");
      await sayLong(window, "first", "second", "third", "fourth");
      await window.say("/compact");
      await window.waitFor("Session compacted", 15);
      await window.keys("C-c");
      await window.waitForExit();
      const again = await lab.newcode();
      await again.say("/sessions");
      await again.waitFor("Lab session");
      await again.keys("Enter");
      await again.waitFor("Send a message");
      await again.say("after it all");
      await again.waitFor("Echo: after it all");
      await assertSummarized(lab);
    },
  },
  {
    name: "a session near the model's limit is summarized by itself",
    async run(lab) {
      const usage = { input: 70_000, output: 100 };
      await lab.model({ big: [{ text: "Read it.", usage }] });
      const window = await chat(lab, "hello [[big]]");
      await sayLong(window, "first", "second", "third");
      await window.say("and on");
      await window.waitFor("Echo: and on");
      await assertSummarized(lab);
    },
  },
  {
    name: "a second window that misses messages says so",
    async run(lab) {
      const first = await chat(lab, "from the first window");
      const second = await lab.newcode();
      await second.say("/sessions");
      await second.waitFor("Lab session");
      await second.keys("Enter");
      await second.waitFor("Echo: from the first window");
      await first.say("only the first has this");
      await first.waitFor("Echo: only the first has this");
      await first.waitFor(IDLE);
      await second.say("and the second goes on");
      await second.waitFor("Part of this session is missing here");
    },
  },
  {
    name: "/sessions says which folder a session belongs to",
    async run(lab) {
      await chat(lab, "in the project");
      const elsewhere = await lab.newcode({ cwd: lab.home });
      await elsewhere.say("/sessions");
      await elsewhere.waitFor(/Lab session.*project/);
    },
  },
  {
    name: "without credits a message is refused and kept, with the way out",
    async run(lab) {
      await lab.control({ credits: 0 });
      const window = await lab.newcode();
      await window.say("do some work");
      await window.waitFor("/upgrade");
      await window.waitFor("do some work");
      const { modelCalls } = await lab.state();
      assert.equal(modelCalls.filter(({ kind }) => kind === "chat").length, 0);
    },
  },
  {
    name: "a turn of many steps is charged once, also if it is stopped",
    async run(lab) {
      await lab.model({
        steps: [bash("true"), bash("echo 2"), DONE],
        stuck: [bash("true"), { text: "Half", hang: true }],
      });
      const window = await chat(lab, "go [[steps]]", { args: RUNS_COMMANDS });
      assert.equal((await lab.state()).charges.length, 1);
      await window.say("go [[stuck]]");
      await window.waitFor("Half");
      await window.keys("Escape");
      await window.say("next");
      await window.waitFor("Echo: next");
      await window.waitFor(IDLE);
      await Bun.sleep(500);
      const { charges } = await lab.state();
      assert.equal(charges.length, 3, JSON.stringify(charges));
    },
  },
  {
    name: "a reply that breaks off says so, and the session goes on",
    async run(lab) {
      await lab.model({
        cut: [{ text: "A part of ".repeat(20), cut: true, chunkMs: 50 }],
      });
      const window = await lab.newcode();
      await window.say("go [[cut]]");
      await window.waitFor("The model provider stopped", 30);
      await window.waitFor("A part of");
      await window.say("and now?");
      await window.waitFor("Echo: and now?");
    },
  },
];
