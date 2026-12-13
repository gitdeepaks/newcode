import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { z } from "zod";
import { App } from "../app";
import { router } from "../routes/router";

/**
 * Runs the real app without a terminal: opens a session and takes `STEPS` one
 * by one. Each waits for the screen to show `until`, then types `input` and
 * presses enter; an empty `input` only presses it. The first prompt is sent
 * by opening the session, as from the home screen. Prints the screen at the
 * end of every step.
 *
 * Tests run this as a child process, because the CLI reads its server,
 * workspace and sign-in when it loads.
 */
const { prompt, steps } = z
  .object({
    prompt: z.string(),
    steps: z.array(
      z.object({ until: z.string(), input: z.string().optional() }),
    ),
  })
  .parse(JSON.parse(process.env.SCRIPT ?? "null"));

await router.navigate("/sessions/test-session", {
  state: { prompt, mode: "build" },
});
const screen = await testRender(<App />, { width: 100, height: 40 });

async function waitFor(text: string): Promise<boolean> {
  const deadline = Date.now() + 15_000;
  let frame = "";
  while (!frame.includes(text) && Date.now() < deadline) {
    await act(() => Bun.sleep(20));
    await screen.renderOnce();
    frame = screen.captureCharFrame();
  }
  console.log(frame);
  return frame.includes(text);
}

for (const { until, input } of steps) {
  if (!(await waitFor(until))) {
    console.error(`The screen never showed: ${until}`);
    process.exit(1);
  }
  if (input !== undefined) {
    // Let the prompt take the keyboard back first.
    await act(() => Bun.sleep(100));
    await act(() => screen.mockInput.typeText(input));
    await act(() => Bun.sleep(100));
    await act(async () => screen.mockInput.pressEnter());
  }
}
process.exit(0);
