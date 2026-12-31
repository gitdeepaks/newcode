import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act, useEffect } from "react";
import { ThemeProvider } from "../lib/theme";
import { TuiLayerManagerProvider } from "../lib/tui-layer-manager";
import { DialogProvider, useDialog } from "./dialog";
import { DiffDialog } from "./diff-dialog";

let rendered: Awaited<ReturnType<typeof testRender>> | undefined;

afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

function Screen({ files }: { files: number }) {
  const { openDialog } = useDialog();
  // biome-ignore lint/correctness/useExhaustiveDependencies: opened once.
  useEffect(() => {
    openDialog({
      title: "Changes",
      content: (
        <DiffDialog
          diff={{
            prompt: "Go",
            undone: false,
            uncovered: [],
            files: Array.from({ length: files }, (_, index) => ({
              path: `file-${index + 1}.bin`,
              status: "modified" as const,
              patch: null,
            })),
          }}
        />
      ),
    });
  }, []);
  return null;
}

test("a long diff has all of the dialog's height, its scrollbar beside it", async () => {
  const screen = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <Screen files={40} />
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width: 100, height: 42 },
  );
  rendered = screen;
  await screen.renderOnce();
  await screen.renderOnce();

  // 30 rows for the files, and each takes 3.
  expect(screen.captureCharFrame().match(/file-\d+\.bin/g)).toHaveLength(10);
});
