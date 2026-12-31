import assert from "node:assert/strict";
import { IDLE, type Scenario } from "../scenario";

export const failures: Scenario[] = [
  {
    name: "a message while the server is down goes back into the prompt",
    async run(lab) {
      const window = await lab.newcode();
      await window.say("first one");
      await window.waitFor("Echo: first one");
      await lab.stopServer();
      await window.say("second one");
      await window.waitFor(/can't be reached|Unable to connect/i);
      const screen = await window.screen();
      assert.equal(screen.split("second one").length - 1, 1, screen);
    },
  },
  {
    name: "a session that gets a 500 while opening says so, and Enter loads it",
    async run(lab) {
      const window = await lab.newcode();
      await window.say("remember me");
      await window.waitFor("Echo: remember me");
      // Until then, Esc stops the turn instead of leaving the session.
      await window.waitFor(IDLE);
      await window.keys("Escape");
      await window.waitFor("Press Enter to open chat");
      await window.say("/sessions");
      await window.waitFor("Lab session");
      await lab.fail({ match: "/messages", status: 500 });
      await window.keys("Enter");
      await window.waitFor("Could not load this session");
      await window.keys("Enter");
      await window.waitFor("Echo: remember me");
    },
  },
  {
    name: "a session opened without a connection says so, and loads later",
    async run(lab) {
      const window = await lab.newcode();
      await window.say("remember me");
      await window.waitFor("Echo: remember me");
      // Until then, Esc stops the turn instead of leaving the session.
      await window.waitFor(IDLE);
      await window.keys("Escape");
      await window.waitFor("Press Enter to open chat");
      await window.say("/sessions");
      await window.waitFor("Lab session");
      await lab.fail({ match: "/messages", cutAfterBytes: 5 });
      await window.keys("Enter");
      await window.waitFor("Could not load this session");
      await window.keys("Enter");
      await window.waitFor("Echo: remember me");
    },
  },
];
