import assert from "node:assert/strict";
import { chat, type Scenario } from "../scenario";

const IN_A_SESSION = [
  "/subagents",
  "/undo",
  "/redo",
  "/revert",
  "/diff",
  "/rename",
  "/fork",
  "/export",
  "/compact",
  "/budget",
];

export const commands: Scenario[] = [
  {
    name: "a command for a session says so on the home screen",
    async run(lab) {
      const window = await lab.newcode();
      for (const command of IN_A_SESSION) {
        await window.say(command);
        await window.waitFor(`Run ${command} inside a session.`);
      }
    },
  },
  {
    name: "/help lists the commands and keys, and costs nothing",
    async run(lab) {
      const window = await lab.newcode({ height: 60 });
      await window.say("/help");
      const screen = await window.waitFor("Commands in a session");
      for (const command of IN_A_SESSION) {
        assert.ok(screen.includes(`${command} `), command);
      }
      assert.match(screen, /ctrl\+j +Start a new line/);
      await window.keys("Escape");
      await window.waitFor("Press Enter to open chat");
      await window.type("one");
      await window.keys("C-j");
      await window.say("two");
      await window.waitFor("Echo: one");
      assert.match(await lab.sentToModel(), /one\\ntwo/);
      assert.doesNotMatch(await lab.sentToModel(), /\/help/);
    },
  },
  {
    name: "/usage, /permissions, /agents and /upgrade open from the home screen",
    async run(lab) {
      const window = await lab.newcode();
      for (const [command, shows] of [
        ["/usage", /Credits remaining: +100,000/],
        ["/permissions", "You haven't allowed anything yet."],
        ["/agents", "Search agents"],
      ] as const) {
        await window.say(command);
        await window.waitFor(shows);
        await window.keys("Escape");
        await window.waitFor("Press Enter to open chat");
      }
      await window.say("/upgrade");
      await window.waitFor("Checkout opened");
      await lab.fail({ match: "POST /payments/checkout", status: 500 });
      await window.say("/upgrade");
      const screen = await window.waitFor("Could not start checkout");
      assert.match(screen, /You[\s│]+paid[\s│]+nothing/);
    },
  },
  {
    name: "/usage in a small window: each row can be read, and the account is named",
    async run(lab) {
      await lab.setLogin({
        accessToken: "oat_1.0",
        user: { sub: "user_lab", email: "asha@example.invalid" },
      });
      const window = await chat(lab, "hi", { width: 80, height: 24 });
      await window.keys("Escape");
      await window.waitFor("Press Enter to open chat");
      await window.say("/usage");
      const screen = await window.waitFor("Credits granted");
      assert.match(screen, / Account: asha@example\.invalid *$/m);
      assert.match(screen, / user_lab *$/m);
      assert.match(screen, / Credits remaining: +99,999 *$/m);
      assert.match(screen, / Claude Haiku 5\.5 +1 credit/);
      assert.match(screen, /\/upgrade/);
    },
  },
  {
    name: "/budget takes a number or off, and says what is wrong with the rest",
    async run(lab) {
      const window = await chat(lab);
      await window.say("/budget");
      await window.waitFor("No session budget");
      await window.say("/budget 50");
      await window.waitFor("Session budget: 50 credits");
      await window.say("/budget -3");
      await window.waitFor("Not a budget");
      const [session] = await lab.sql(
        `SELECT "budgetCredits" FROM "Session" LIMIT 1`,
      );
      assert.equal(session?.budgetCredits, 50);
    },
  },
  {
    name: "a session that reached its budget asks, and goes on once it is raised",
    async run(lab) {
      await lab.model({
        dear: [{ text: "That was dear.", usage: { input: 9_000, output: 9 } }],
        next: [{ text: "Went on." }],
      });
      const window = await chat(lab, "one [[dear]]");
      await window.say("/budget 1");
      await window.waitFor("Session budget: 1 credit");
      await window.say("two [[next]]");
      await window.waitFor("Session budget reached");
      await window.keys("Enter");
      await window.waitFor("Went on.");
    },
  },
  {
    name: "/rename names the session, and says why a name can't be used",
    async run(lab) {
      const window = await chat(lab);
      await window.say(`/rename ${"x".repeat(200)}`);
      await window.waitFor("A name can have 120 characters at most.");
      await window.say('/rename नई "quoted" title');
      await window.waitFor("Session renamed");
      await window.say("/sessions");
      await window.waitFor('नई "quoted" title');
    },
  },
  {
    name: "/export writes Markdown and JSON, and no other format",
    async run(lab) {
      const window = await chat(lab, "remember the blue door");
      await window.say("/export pdf");
      await window.waitFor("Unknown format");
      await window.say("/export");
      await window.waitFor("Session exported");
      await window.say("/export json");
      await window.waitFor(".json");
      const files = (await lab.sh("ls")).trim().split("\n");
      assert.equal(files.length, 2, files.join());
      for (const file of files) {
        assert.match(await lab.read(`project/${file}`), /the blue door/);
      }
    },
  },
  {
    name: "/fork copies the session, and the original stays as it is",
    async run(lab) {
      const window = await chat(lab, "first thing");
      await window.say("/fork");
      await window.waitFor("Fork from a message");
      await window.keys("Enter");
      await window.waitFor("Forked into a new session");
      await window.say("only in the copy");
      await window.waitFor("Echo: only in the copy");
      const rows = await lab.sql(
        `SELECT "sessionId", count(*) AS messages FROM "Message" WHERE role::text = 'user' GROUP BY 1 ORDER BY 2`,
      );
      assert.deepEqual(
        rows.map(({ messages }) => messages),
        [1, 2],
      );
    },
  },
  {
    name: "/model is kept for the next start, and names the provider right",
    async run(lab) {
      const window = await lab.newcode();
      await window.say("/model");
      await window.waitFor("OpenAI");
      await window.type("Luna");
      await window.waitUntilGone("Sonnet");
      await window.keys("Enter");
      await window.waitFor(/Luna OpenAI/);
      const second = await lab.newcode();
      await second.waitFor(/Luna OpenAI/);
    },
  },
  {
    name: "/theme: Esc leaves the theme as it was, Enter keeps the new one",
    async run(lab) {
      const window = await lab.newcode();
      const config = () => lab.read("home/.config/newcode/config.json");
      const before = await config();
      await window.say("/theme");
      await window.waitFor("Theme");
      await window.keys("Down", "Down", "Escape");
      await window.waitFor("Press Enter to open chat");
      assert.equal(await config(), before);
      await window.say("/theme");
      await window.waitFor("Theme");
      await window.keys("Down", "Down", "Enter");
      await window.waitFor("Press Enter to open chat");
      assert.notEqual(await config(), before);
    },
  },
  {
    name: "in Plan the agent has no tool that writes",
    async run(lab) {
      const window = await lab.newcode();
      await window.keys("Tab");
      await window.waitFor("Plan ·");
      await window.say("what is here?");
      await window.waitFor("Echo: what is here?");
      const { modelCalls } = await lab.state();
      const tools = modelCalls.find(({ kind }) => kind === "chat")?.tools ?? [];
      assert.ok(tools.includes("read_file"), tools.join());
      for (const tool of ["write_file", "edit_file", "bash", "git_commit"]) {
        assert.ok(!tools.includes(tool), tool);
      }
    },
  },
];
