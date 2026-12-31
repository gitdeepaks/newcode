import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act, useEffect } from "react";
import { ThemeProvider } from "../lib/theme";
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
