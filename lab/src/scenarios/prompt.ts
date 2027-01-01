import assert from "node:assert/strict";
import type { Scenario } from "../scenario";

export const prompt: Scenario[] = [
  {
    name: "a message gets its answer, and the session its name",
    async run(lab) {
      await lab.model({ hi: [{ text: "Hello from the lab." }] });
      const window = await lab.newcode();
      await window.say("say hi [[hi]]");
      await window.waitFor("Hello from the lab.");
      await window.keys("Escape");
      await window.waitFor("Press Enter to open chat");
      await window.say("/sessions");
      await window.waitFor("Lab session");
    },
  },
  {
    name: "the last letters and Enter in one write: the whole message is sent",
    async run(lab) {
      const window = await lab.newcode();
      await window.keys("Enter");
      await window.waitFor("Send a message");
      await window.type("do not delete the fil");
      await Bun.sleep(300);
      await window.typeAndEnter("es");
      await window.waitFor("Echo: do not delete the files");
    },
  },
  {
    name: "whole messages with Enter in one write: each is sent once, in order",
    async run(lab) {
      const window = await lab.newcode();
      const messages = ["one alpha", "two bravo", "three charlie"];
      for (const message of messages) {
        await window.typeAndEnter(message);
        await window.waitFor(`Echo: ${message}`);
        // The suggestion comes with the end of the turn.
        await window.waitFor("Add a test for it");
      }
      const rows = await lab.sql(
        `SELECT payload::text AS payload FROM "Message" WHERE role::text = 'user' ORDER BY "createdAt"`,
      );
      assert.deepEqual(
        rows.map(({ payload }) =>
          messages.find((message) => String(payload).includes(message)),
        ),
        messages,
      );
    },
  },
];
