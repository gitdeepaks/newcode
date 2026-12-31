import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { ThemeProvider } from "../lib/theme";
import { TuiLayerManagerProvider } from "../lib/tui-layer-manager";
import { Dialog, DialogOverlay, DialogProvider } from "./dialog";
import { UsageDetails } from "./usage-dialog";

let rendered: Awaited<ReturnType<typeof testRender>> | undefined;
afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

const MODELS = ["GPT-6 Luna", "GPT-6.2 Sol", "Claude Haiku 5.5"];
const SESSIONS = ["Fix the login", "Add tests", "Rename", "Docs", "The last"];

async function show(height: number, models: string[], sessions: string[]) {
  rendered = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <DialogOverlay>
            <Dialog title="Usage" maxWidth={72}>
              <UsageDetails
                user={{
                  sub: "user_2pQ8bT0Yc5fJr3mWx7Zk4LsVn1D",
                  email: "asha@example.invalid",
                }}
                state={{
                  status: "success",
                  usage: {
                    remaining: 1874,
                    used: 126,
                    granted: 2000,
                    balance: 1874,
                    spendableCredits: 1874,
                    recent: {
                      days: 7,
                      totalCredits: 12,
                      models: models.map((label) => ({ label, credits: 4 })),
                      sessions: sessions.map((title) => ({
                        id: title,
                        title,
                        credits: 2,
                      })),
                    },
                  },
                }}
              />
            </Dialog>
          </DialogOverlay>
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width: 80, height },
  );
  await rendered.renderOnce();
  await rendered.renderOnce();
  return rendered;
}

/** What always shows, each on a row of its own. */
const FIXED = [
  /^ +Usage +esc *$/,
  /^ +Account: asha@example\.invalid *$/,
  /^ +user_2pQ8bT0Yc5fJr3mWx7Zk4LsVn1D *$/,
  /^ +Credits remaining: +1,874 *$/,
  /^ +Credits used: +126 *$/,
  /^ +Credits granted: +2,000 *$/,
  /\/upgrade/,
];

test.each([
  ["a small window, nothing used lately", 24, [], []],
  ["a small window, one of each", 24, MODELS.slice(0, 1), ["Fix the login"]],
  ["a small window, a full list", 24, MODELS, SESSIONS],
  ["a large window, a full list", 45, MODELS, SESSIONS],
])("no row is drawn over another: %s", async (_, height, models, sessions) => {
  const lines = (await show(height, models, sessions))
    .captureCharFrame()
    .split("\n");

  const at = FIXED.map((row) => lines.findIndex((line) => row.test(line)));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(new Set(at).size).toBe(at.length);
});

test("in a small window the list scrolls, in a large one all of it shows", async () => {
  const small = await show(24, MODELS, SESSIONS);
  expect(small.captureCharFrame()).toContain("GPT-6 Luna");
  expect(small.captureCharFrame()).not.toContain("The last");
  expect(small.captureCharFrame()).toContain("↑↓ scroll");
  await act(async () => {
    for (let i = 0; i < 20; i += 1) small.mockInput.pressArrow("down");
  });
  await small.renderOnce();
  expect(small.captureCharFrame()).toContain("The last");
  act(() => small.renderer.destroy());

  const large = (await show(45, MODELS, SESSIONS)).captureCharFrame();
  expect(large).toContain("GPT-6 Luna");
  expect(large).toContain("The last");
  expect(large).not.toContain("scroll");
});
