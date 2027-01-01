import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { promptKeys } from "../lib/keys";
import { promptCommands } from "../lib/prompt-commands";
import { ThemeProvider } from "../lib/theme";
import { TuiLayerManagerProvider } from "../lib/tui-layer-manager";
import { DialogOverlay, DialogProvider } from "./dialog";
import { HelpDialog } from "./help-dialog";

let rendered: Awaited<ReturnType<typeof testRender>> | undefined;
afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

async function show(width: number, height: number) {
  rendered = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <DialogOverlay>
            <HelpDialog />
          </DialogOverlay>
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width, height },
  );
  await rendered.renderOnce();
  await rendered.renderOnce();
  return rendered;
}

const ROWS = [
  ...promptCommands.map(({ name, description }) => [name, description]),
  ...Object.values(promptKeys).map(({ label, does }) => [label, does]),
] as [string, string][];

test("has each command and key on a row of its own, whole", async () => {
  const { captureCharFrame } = await show(80, 60);
  const lines = captureCharFrame().split("\n");
  for (const [name, does] of ROWS) {
    expect(
      lines.filter((line) => line.includes(` ${name} `) && line.includes(does)),
    ).toHaveLength(1);
  }
  expect(captureCharFrame()).not.toContain("scroll");
});

test("scrolls in a small window, and its last row can be reached", async () => {
  const { captureCharFrame, mockInput, renderOnce } = await show(80, 24);
  const last = ROWS.at(-1)?.[1] ?? "";
  expect(captureCharFrame()).toContain("/new");
  expect(captureCharFrame()).not.toContain(last);
  expect(captureCharFrame()).toContain("scroll");
  for (let pressed = 0; pressed < 50; pressed += 1) {
    act(() => mockInput.pressArrow("down"));
  }
  await renderOnce();
  expect(captureCharFrame()).toContain(last);
  expect(captureCharFrame()).toContain("adds a file");
});
