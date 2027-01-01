import assert from "node:assert/strict";
import { chat, IDLE, RUNS_COMMANDS, type Scenario } from "../scenario";

export const keys: Scenario[] = [
  {
    name: "what is typed during a reply is kept, and Enter sends it after it",
    async run(lab) {
      await lab.model({ slow: [{ text: "Slow one done.", delayMs: 2_500 }] });
      const window = await lab.newcode();
      await window.say("go [[slow]]");
      await window.waitFor("Thinking");
      await window.say("and then this");
      await window.waitFor("sends after the reply");
      await window.waitFor("Echo: and then this");
      const sent = await lab.sentToModel();
      assert.ok(sent.indexOf("Slow one done.") < sent.indexOf("and then this"));
    },
  },
  {
    name: "Esc stops a reply that hangs, and the next message is answered",
    async run(lab) {
      await lab.model({ stuck: [{ text: "Half of", hang: true }] });
      const window = await lab.newcode();
      await window.say("go [[stuck]]");
      await window.waitFor("Half of");
      await window.keys("Escape");
      await window.waitFor("Send a message");
      await window.say("still there?");
      await window.waitFor("Echo: still there?");
    },
  },
  {
    name: "Esc stops a command and all that it started",
    async run(lab) {
      await lab.model({
        long: [
          {
            calls: [
              {
                tool: "bash",
                input: { command: "touch started; sleep 97 & sleep 98; true" },
              },
            ],
          },
        ],
      });
      const window = await lab.newcode({ args: RUNS_COMMANDS });
      await window.say("go [[long]]");
      while (!(await lab.exists("project/started"))) {
        await Bun.sleep(50);
      }
      await window.keys("Escape");
      await window.waitFor("Send a message");
      const left = await lab.sh("pgrep -fl 'sleep 9[78]' || true");
      assert.equal(left, "");
    },
  },
  {
    name: "Ctrl+C clears the text first, and then quits with nothing left behind",
    async run(lab) {
      const window = await chat(lab);
      await window.type("half a thought");
      await window.waitFor("half a thought");
      await window.keys("C-c");
      await window.waitUntilGone("half a thought");
      await window.keys("C-c");
      assert.equal(await window.waitForExit(), 0);
    },
  },
  {
    name: "a long paste arrives whole, and the prompt grows with it",
    async run(lab) {
      const window = await lab.newcode();
      await window.keys("Enter");
      await window.waitFor("Send a message");
      const lines = Array.from({ length: 400 }, (_, i) => `row ${i + 1} नमस्ते`);
      await window.paste(lines.join("\n"));
      // A third of the screen, and no more.
      await window.waitFor(/row 389 [\s\S]*row 400 /);
      await window.keys("Enter");
      await window.waitFor(IDLE);
      const sent = await lab.sentToModel();
      assert.ok(sent.includes("row 1 नमस्ते"));
      assert.ok(sent.includes("row 200 नमस्ते"));
      assert.ok(sent.includes("row 400 नमस्ते"));
    },
  },
  {
    name: "a bell or a backspace in a paste doesn't spoil the line",
    async run(lab) {
      const window = await lab.newcode();
      await window.keys("Enter");
      await window.waitFor("Send a message");
      await window.paste("one\x07 two\x08 three");
      await window.waitFor("one two three");
      await window.keys("Enter");
      await window.waitFor("Echo: one two three");
    },
  },
  {
    name: "a window made small and large again still works",
    async run(lab) {
      const window = await chat(lab, "say hi");
      for (const [width, height] of [
        [40, 12],
        [24, 8],
        [10, 4],
        [200, 60],
        [80, 24],
      ] as const) {
        await window.resize(width, height);
        await Bun.sleep(150);
      }
      await window.say("still fine?");
      await window.waitFor("Echo: still fine?");
    },
  },
  {
    name: "Esc with text in the prompt keeps it, and says how to leave",
    async run(lab) {
      const window = await chat(lab);
      await window.type("not lost");
      await window.waitFor("not lost");
      await window.keys("Escape");
      const screen = await window.waitFor("Your text is still in the prompt");
      assert.match(screen, /│ not lost/);
    },
  },
];
