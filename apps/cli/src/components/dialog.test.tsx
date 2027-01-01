import { afterEach, expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { testRender } from "@opentui/react/test-utils";
import { act, useEffect } from "react";
import { ThemeProvider, themeService } from "../lib/theme";
import { type ThemeName, themeNames } from "../lib/theme-names";
import { TuiLayerManagerProvider } from "../lib/tui-layer-manager";
import { DialogProvider, useDialog } from "./dialog";
import { ToastProvider, toast } from "./toast";

let rendered: Awaited<ReturnType<typeof testRender>> | undefined;
afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

type Open = ReturnType<typeof useDialog>["openDialog"];

function Opener({ onReady }: { onReady: (open: Open) => void }) {
  const { openDialog } = useDialog();
  useEffect(() => onReady(openDialog), [onReady, openDialog]);
  return null;
}

test("a dialog takes away the messages from before it, and shows newer ones", async () => {
  let open: Open = () => {};
  const screen = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <ToastProvider>
          <DialogProvider>
            <Opener
              onReady={(openDialog) => {
                open = openDialog;
              }}
            />
          </DialogProvider>
        </ToastProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width: 80, height: 24 },
  );
  rendered = screen;
  async function frame() {
    await screen.renderOnce();
    return screen.captureCharFrame();
  }

  act(() => {
    toast.error("You are signed out");
  });
  expect(await frame()).toContain("You are signed out");

  act(() => open({ title: "Sign in", body: <text>In the browser</text> }));
  const opened = await frame();
  expect(opened).toContain("In the browser");
  expect(opened).not.toContain("You are signed out");

  act(() => {
    toast.error("The browser didn't open");
  });
  expect(await frame()).toContain("The browser didn't open");
});

/** The colour drawn behind each cell of a row, as red, green and blue. */
function backgrounds(row: number): number[][] {
  const line = rendered?.captureSpans().lines[row];
  return (line?.spans ?? []).flatMap(({ bg, width }) =>
    Array.from({ length: width }, () => bg.toInts().slice(0, 3)),
  );
}

async function openOver(themeName: ThemeName, screen: string | undefined) {
  let open: Open = () => {};
  const screenRenderer = await testRender(
    <ThemeProvider themeName={themeName}>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <box
            width="100%"
            height="100%"
            {...(screen === undefined ? {} : { backgroundColor: screen })}
          >
            <Opener
              onReady={(openDialog) => {
                open = openDialog;
              }}
            />
          </box>
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width: 60, height: 20 },
  );
  rendered = screenRenderer;
  act(() => open({ title: "Usage", body: <text>Credits</text> }));
  await screenRenderer.renderOnce();
}

test.each([...themeNames])(
  "behind a dialog the chat gets darker: %s",
  async (name) => {
    const theme = themeService.getTheme(name);
    await openOver(name, theme.bg);
    const screen = RGBA.fromHex(theme.bg).toInts();

    const [corner = []] = backgrounds(0);
    corner.forEach((channel, i) => {
      expect(channel).toBeLessThanOrEqual(screen[i] ?? 0);
    });
    expect(sum(corner)).toBeLessThan(sum(screen.slice(0, 3)) * 0.75);
    // The dialog itself stays as the theme has it.
    expect(backgrounds(10)[30]).toEqual(
      RGBA.fromHex(theme.dialogSurface).toInts().slice(0, 3),
    );
  },
);

test.each([...themeNames])(
  "over the terminal's own background it is dark too: %s",
  async (name) => {
    await openOver(name, undefined);

    const [corner = []] = backgrounds(0);
    expect(corner).toHaveLength(3);
    expect(Math.max(...corner)).toBeLessThan(40);
  },
);

function sum(numbers: number[]): number {
  return numbers.reduce((total, each) => total + each, 0);
}
