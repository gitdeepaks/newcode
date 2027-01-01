import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { ThemeProvider } from "../lib/theme";
import { TuiLayerManagerProvider } from "../lib/tui-layer-manager";
import { DialogProvider } from "./dialog";
import { ModelDialog } from "./model-dialog";

let rendered: Awaited<ReturnType<typeof testRender>> | undefined;
afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

test("names no key that does nothing", async () => {
  rendered = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <ModelDialog
            activeModelId="claude-haiku-5-5"
            onSelect={() => {}}
            onClose={() => {}}
          />
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width: 100, height: 40 },
  );
  await rendered.renderOnce();
  const frame = rendered.captureCharFrame();
  expect(frame).toContain("Select model");
  expect(frame).not.toMatch(/ctrl\+|Connect provider|Favorite/);
});
