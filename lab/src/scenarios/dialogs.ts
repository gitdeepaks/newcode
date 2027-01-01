import assert from "node:assert/strict";
import { brightness } from "../colours";
import type { Scenario } from "../scenario";
import type { Scripts } from "../script";
import type { Terminal } from "../terminal";

const REMOVES: Scripts = {
  rm: [
    { calls: [{ tool: "bash", input: { command: "rm -f a.txt" } }] },
    { text: "Turn over." },
  ],
};

const DIALOGS = [
  ["/usage", "Credits remaining"],
  ["/model", "Select model"],
  ["/theme", "Search themes"],
  ["/sessions", "Sessions"],
  ["/permissions", "Permissions"],
] as const;

/** What is behind the dialog is dark, and so is the dialog. */
async function assertDark(window: Terminal, where: string) {
  const cells = await window.backgrounds();
  const middle = Math.floor(cells.length / 2);
  for (const [name, cell] of [
    ["the top left corner", cells[0]?.[0]],
    ["the left edge", cells[middle]?.[0]],
    ["the middle", cells[middle]?.[50]],
  ] as const) {
    assert.ok(cell, `${where}: ${name} has no colour of its own`);
    assert.ok(brightness(cell) < 60, `${where}: ${name} is ${cell}`);
  }
}

export const dialogs: Scenario[] = [
  ...(["truecolor", "256 colours"] as const).map(
    (colours): Scenario => ({
      name: `what is behind a dialog is dark, in ${colours}`,
      async run(lab) {
        const env =
          colours === "truecolor"
            ? {}
            : { TERM: "xterm-256color", COLORTERM: "" };
        const window = await lab.newcode({ env, width: 100, height: 30 });
        for (const [command, shows] of DIALOGS) {
          await window.say(command);
          await window.waitFor(shows);
          await assertDark(window, `${command} on the home screen`);
          await window.keys("Escape");
          await window.waitUntilGone(shows);
        }
        await window.say("Hello");
        await window.waitFor("Add a test for it");
        await window.keys("C-u");
        await window.say("/usage");
        await window.waitFor("Credits remaining");
        await assertDark(window, "/usage in a chat");
      },
    }),
  ),
  {
    name: "a command that deletes: Enter alone allows nothing, Esc is no",
    async run(lab) {
      await lab.write("project/a.txt", "mine");
      await lab.model(REMOVES);
      const window = await lab.newcode();
      await window.say("go [[rm]]");
      await window.waitFor("Run this command?");
      await window.keys("Enter");
      await Bun.sleep(300);
      await window.waitFor("Run this command?");
      await window.keys("Escape");
      await window.waitFor("Turn over.");
      assert.ok(await lab.exists("project/a.txt"));
      const [result] = await lab.toolResults();
      assert.match(result ?? "", /^Not run/);
    },
  },
  {
    name: "Once allows one call, and the next one is asked about again",
    async run(lab) {
      await lab.write("project/a.txt", "mine");
      await lab.model(REMOVES);
      const window = await lab.newcode();
      await window.say("go [[rm]]");
      await window.waitFor("Run this command?");
      await window.keys("Down", "Enter");
      await window.waitFor("Turn over.");
      assert.ok(!(await lab.exists("project/a.txt")));
      await window.say("again [[rm]]");
      await window.waitFor("Run this command?");
    },
  },
  {
    name: "without a sandbox, each command is asked about",
    platform: "linux",
    async run(lab) {
      await lab.model({
        touch: [
          { calls: [{ tool: "bash", input: { command: "touch made.txt" } }] },
          { text: "Turn over." },
        ],
      });
      const window = await lab.newcode();
      await window.waitFor("no sandbox");
      await window.say("go [[touch]]");
      await window.waitFor("Run this command?");
      assert.ok(!(await lab.exists("project/made.txt")));
      await window.keys("Escape");
      await window.waitFor("Turn over.");
      assert.ok(!(await lab.exists("project/made.txt")));
    },
  },
  {
    name: "No with a reason tells the model what to do instead",
    async run(lab) {
      await lab.model(REMOVES);
      const window = await lab.newcode();
      await window.say("go [[rm]]");
      await window.waitFor("Run this command?");
      await window.keys("Up", "Enter");
      await window.waitFor("What should it do instead?");
      await window.say("move it to old/ instead");
      await window.waitFor("Turn over.");
      const [result] = await lab.toolResults();
      assert.match(result ?? "", /move it to old\/ instead/);
    },
  },
  {
    name: "the agent's question takes an option, or an answer of one's own",
    async run(lab) {
      const question = {
        question: "Which colour?",
        options: [{ label: "Red", description: "warm" }, { label: "Blue" }],
      };
      await lab.model({
        ask: [
          { calls: [{ tool: "question", input: question }] },
          { calls: [{ tool: "question", input: question }] },
          { text: "Thank you." },
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[ask]]");
      await window.waitFor("Which colour?");
      await window.type("2");
      while ((await lab.toolResults()).length < 1) {
        await Bun.sleep(50);
      }
      await window.waitFor("Which colour?");
      await window.type("3");
      await window.waitFor("Your answer");
      await window.say("green, like the door");
      await window.waitFor("Thank you.");
      const [first, second] = await lab.toolResults();
      assert.match(first ?? "", /Blue/);
      assert.match(second ?? "", /green, like the door/);
    },
  },
  {
    name: "a question that opens while the user types isn't answered by that",
    async run(lab) {
      await lab.model({
        ask: [
          {
            delayMs: 1_500,
            calls: [
              {
                tool: "question",
                input: {
                  question: "Which colour?",
                  options: [{ label: "Red" }, { label: "Blue" }],
                },
              },
            ],
          },
          { text: "Thank you." },
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[ask]]");
      await window.waitFor("Thinking");
      for (let key = 0; key < 40; key += 1) {
        await window.type("1");
        await Bun.sleep(60);
      }
      await window.waitFor("Which colour?");
      await Bun.sleep(900);
      await window.type("2");
      await window.waitFor("Thank you.");
      const [result] = await lab.toolResults();
      assert.match(result ?? "", /Blue/);
    },
  },
  {
    name: "the task list shows what is done and what is next",
    async run(lab) {
      await lab.model({
        todo: [
          {
            calls: [
              {
                tool: "todo_write",
                input: {
                  todos: [
                    { content: "First thing", status: "done" },
                    { content: "Second thing", status: "in_progress" },
                    { content: "Third thing", status: "pending" },
                  ],
                },
              },
            ],
          },
          { text: "All planned.", delayMs: 1_500 },
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[todo]]");
      await window.waitFor("Second thing");
      await window.waitFor("All planned.");
    },
  },
];
