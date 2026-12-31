import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { z } from "zod";
import { App } from "../app";
import { BUSY_PROMPT_ID } from "../components/prompt-text-area";
import { router } from "../routes/router";

/**
 * Runs the real app without a terminal: opens a session and takes `STEPS` one
 * by one. Each waits for the screen to show `until`, and no longer to show
 * `gone`. Then it waits for a text field to take input, types `input` and
 * presses enter; an empty `input` only presses it, at once. `enters` presses it
 * that many times, with no render between, and `thenKey` right after it in the same
 * tick, so that nothing the enter started can be done by then. `typeAhead` is
 * typed at once, whether or not a field takes it. `typeOn` is typed key by key,
 * without a pause, while a chat opens. `write` arrives as one piece, as from a
 * terminal that is behind: React renders only after its last key. `keys` are pressed instead, one after
 * the other, `click` is a text to click on, `quit` closes the app as Ctrl+C does, and `crash` ends
 * it as `kill -9` does. `touch` makes a file, for the test to see how far it
 * is, and `waitMs` waits before the input. The first prompt is sent by opening the session, as
 * from the home screen; without one the app starts on the home screen. Prints
 * the screen at the end of every step.
 *
 * Tests run this as a child process, because the CLI reads its server,
 * workspace and sign-in when it loads.
 */
const keySchema = z.enum([
  "up",
  "down",
  "left",
  "right",
  "enter",
  "escape",
  "delete",
  "tab",
  "ctrl+c",
  "ctrl+o",
  "ctrl+d",
  "hold ctrl+d",
]);
const { prompt, steps } = z
  .object({
    prompt: z.string().nullable(),
    steps: z.array(
      z.object({
        until: z.string(),
        input: z.string().optional(),
        enters: z.number().optional(),
        thenKey: keySchema.exclude(["hold ctrl+d"]).optional(),
        typeAhead: z.string().optional(),
        typeOn: z.string().optional(),
        write: z.string().optional(),
        gone: z.string().optional(),
        touch: z.string().optional(),
        waitMs: z.number().optional(),
        keys: z.array(keySchema).optional(),
        click: z.string().optional(),
        quit: z.boolean().optional(),
        crash: z.boolean().optional(),
      }),
    ),
  })
  .parse(JSON.parse(process.env.SCRIPT ?? "null"));

if (prompt !== null) {
  await router.navigate("/sessions/test-session", {
    state: { prompt, mode: "build" },
  });
}
const screen = await testRender(<App />, {
  width: 100,
  height: 40,
  // As in `index.tsx`: the app decides what Ctrl+C does.
  exitOnCtrlC: false,
});

/**
 * Without a sandbox (on Linux, in CI), newcode asks before any command that
 * isn't known to only read (ADR-0017). A test about something else answers
 * those with Once, as a user would who trusts the commands. The questions
 * themselves have tests of their own.
 */
const NO_SANDBOX_QUESTION = "isn't known to only read, and there is no sandbox";

async function waitFor(text: string, gone?: string): Promise<boolean> {
  const isThere = (frame: string) =>
    frame.includes(text) && (gone === undefined || !frame.includes(gone));
  const deadline = Date.now() + 15_000;
  let frame = "";
  while (!isThere(frame) && Date.now() < deadline) {
    await act(() => Bun.sleep(20));
    await screen.renderOnce();
    frame = screen.captureCharFrame();
    if (
      !frame.includes(text) &&
      frame.replace(/\s+/g, " ").includes(NO_SANDBOX_QUESTION)
    ) {
      // Nothing is selected at first; the first choice is Once.
      await press("down");
      await press("enter");
    }
  }
  console.log(frame);
  return isThere(frame);
}

/**
 * The prompt takes text while a turn runs, but sends nothing, and Tab does
 * nothing. A reply shows before its turn ends.
 */
async function waitForTextField(): Promise<boolean> {
  // Short enough to say so before the test times out.
  const deadline = Date.now() + 10_000;
  const isThere = () => {
    const field = screen.renderer.currentFocusedEditor;
    return field !== null && field.id !== BUSY_PROMPT_ID;
  };
  while (!isThere() && Date.now() < deadline) {
    await act(() => Bun.sleep(20));
  }
  return isThere();
}

/**
 * Types the first half on the home screen and the rest from the moment the app
 * goes to the chat. A key each time a timer fires, so that some come between
 * React's commit and the effects after it, as they do from a real terminal. Not in `act`, which would do all of
 * React's work before the next key.
 */
async function typeWhileOpening(text: string) {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  const half = Math.floor(text.length / 2);
  for (const [index, key] of [...text].entries()) {
    while (index === half && router.state.location.pathname === "/") {
      await nextTurn();
    }
    screen.mockInput.pressKey(key);
    await nextTurn();
  }
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
}

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function press(key: z.infer<typeof keySchema>) {
  // A lone escape is only known for one after a moment without more input.
  await act(() => Bun.sleep(100));
  if (key === "hold ctrl+d") {
    return holdCtrlD();
  }
  if (key === "tab") {
    // It does nothing while a turn runs either.
    await waitForTextField();
  }
  act(() => sendKey(key));
  await act(() => Bun.sleep(100));
}

/** At once: the app has handled it when this returns. */
function sendKey(key: Exclude<z.infer<typeof keySchema>, "hold ctrl+d">) {
  switch (key) {
    case "up":
    case "down":
    case "left":
    case "right":
      return screen.mockInput.pressArrow(key);
    case "enter":
      return screen.mockInput.pressEnter();
    case "escape":
      return screen.mockInput.pressEscape();
    case "delete":
      return screen.mockInput.pressBackspace();
    case "tab":
      return screen.mockInput.pressTab();
    case "ctrl+c":
      return screen.mockInput.pressCtrlC();
    case "ctrl+o":
      return screen.mockInput.pressKey("o", { ctrl: true });
    case "ctrl+d":
      return screen.mockInput.pressKey("d", { ctrl: true });
  }
}

/** As a terminal sends a held key: once, and after a wait again and again. */
async function holdCtrlD() {
  act(() => screen.mockInput.pressKey("d", { ctrl: true }));
  await act(() => Bun.sleep(400));
  for (let count = 0; count < 25; count += 1) {
    act(() => screen.mockInput.pressKey("d", { ctrl: true }));
    await act(() => Bun.sleep(40));
  }
  // Longer than a delete would wait.
  await act(() => Bun.sleep(400));
}

for (const step of steps) {
  const {
    until,
    input,
    enters = 1,
    thenKey,
    typeAhead,
    typeOn,
    write,
    gone,
    touch,
    waitMs = 0,
    keys = [],
    click,
    quit = false,
    crash,
  } = step;
  if (!(await waitFor(until, gone))) {
    console.error(`The screen never showed: ${until}`);
    process.exit(1);
  }
  if (touch !== undefined) {
    await Bun.write(touch, "");
  }
  await act(() => Bun.sleep(waitMs));
  if (input !== undefined) {
    // Let the prompt take the keyboard back first.
    await act(() => Bun.sleep(100));
    // A dialog that only takes enter may have no text field.
    if (input !== "" && !(await waitForTextField())) {
      console.error(`No text field took: ${input}`);
      process.exit(1);
    }
    await act(() => screen.mockInput.typeText(input));
    await act(() => Bun.sleep(100));
    // One `act`, so React renders only after the last.
    await act(async () => {
      for (let count = 0; count < enters; count += 1) {
        screen.mockInput.pressEnter();
      }
      if (thenKey !== undefined) {
        sendKey(thenKey);
      }
    });
  }
  if (typeAhead !== undefined) {
    await act(() => screen.mockInput.typeText(typeAhead));
  }
  if (typeOn !== undefined) {
    await typeWhileOpening(typeOn);
  }
  if (write !== undefined) {
    // A dialog that is moved through with the arrows may have no text field.
    if (!write.startsWith("\x1b") && !(await waitForTextField())) {
      console.error(`No text field took: ${write}`);
      process.exit(1);
    }
    act(() => {
      screen.renderer.stdin.emit("data", Buffer.from(write));
    });
  }
  if (click !== undefined) {
    const lines = screen.captureCharFrame().split("\n");
    const row = lines.findIndex((line) => line.includes(click));
    await act(() =>
      screen.mockMouse.click(lines[row]?.indexOf(click) ?? 0, row),
    );
  }
  for (const key of keys) {
    await press(key);
  }
  if (crash === true) {
    process.kill(process.pid, "SIGKILL");
    // It may take a moment to arrive.
    await Bun.sleep(5_000);
  }
  if (quit) {
    act(() => screen.renderer.destroy());
  }
}
// After quitting, the process has to end by itself, as the real one does.
if (!steps.some(({ quit }) => quit)) {
  process.exit(0);
}
