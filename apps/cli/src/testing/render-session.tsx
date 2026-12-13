import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { App } from "../app";
import { router } from "../routes/router";

/**
 * Runs the real app without a terminal: opens a session, sends `PROMPT`, and
 * prints the screen once it shows `UNTIL`. Tests run this as a child process,
 * because the CLI reads its server, workspace and sign-in when it loads.
 */
const { PROMPT: prompt, UNTIL: until } = process.env;
if (prompt === undefined || until === undefined) {
  throw new Error("Set PROMPT and UNTIL");
}

await router.navigate("/sessions/test-session", {
  state: { prompt, mode: "build" },
});
const screen = await testRender(<App />, { width: 100, height: 40 });

const deadline = Date.now() + 15_000;
let frame = "";
while (!frame.includes(until) && Date.now() < deadline) {
  await act(() => Bun.sleep(20));
  await screen.renderOnce();
  frame = screen.captureCharFrame();
}
console.log(frame);
process.exit(frame.includes(until) ? 0 : 1);
