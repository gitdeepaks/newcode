import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { ThemeProvider } from "../lib/theme";
import { TuiLayerManagerProvider } from "../lib/tui-layer-manager";
import { DialogProvider } from "./dialog";
import {
  SearchListDialog,
  type SearchListDialogOption,
} from "./search-list-dialog";

let rendered: Awaited<ReturnType<typeof testRender>> | undefined;
afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

/** The lines of a list as `/sessions` shows it. */
async function rows(
  width: number,
  options: SearchListDialogOption[],
  rowLayout: "columns" | "title-metadata" = "title-metadata",
) {
  rendered = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <SearchListDialog
            title="Sessions"
            options={options}
            maxWidth="96%"
            rowLayout={rowLayout}
          />
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width, height: 24 },
  );
  await rendered.renderOnce();
  return rendered.captureCharFrame().split("\n");
}

test.each([80, 110])(
  "each session has one row in %i columns",
  async (width) => {
    const lines = await rows(width, [
      { id: "a", label: "Fix the login", metadata: "my-project · 7:02 PM" },
      {
        id: "b",
        label: `Why does ${"the very long title ".repeat(8)}`,
        metadata: "a-folder-with-a-long-na… · about 14 hours ago",
      },
      { id: "c", label: "Last one", metadata: "7:02 PM" },
    ]);

    const first = lines.findIndex((line) => line.includes("Fix the login"));
    expect(lines[first]).toContain("my-project · 7:02 PM");
    expect(lines[first + 1]).toContain("Why does the");
    expect(lines[first + 1]).toContain("14 hours ago");
    expect(lines[first + 2]).toContain("Last one");
    expect(lines[first + 2]).toContain("7:02 PM");
  },
);

test("in a narrow window the title keeps some room", async () => {
  const lines = await rows(44, [
    {
      id: "a",
      label: "Fix the login",
      metadata: "a-folder-with-a-long-na… · about 14 hours ago",
    },
    { id: "b", label: "Last one", metadata: "7:02 PM" },
  ]);

  const first = lines.findIndex((line) => line.includes("Fix the lo"));
  expect(first).toBeGreaterThan(-1);
  expect(lines[first + 1]).toContain("Last one");
});

test.each([
  [110, /Solarized Dark {2}Balanced cyan and yellow palette +active/],
  [80, /Solarized Dark {2}Balanced cyan and yellow.* active/],
])(
  "in columns, as /theme has them, each option has one row in %i columns",
  async (width, first) => {
    const lines = await rows(
      width,
      [
        {
          id: "a",
          label: "Solarized Dark",
          description: "Balanced cyan and yellow palette",
          metadata: "active",
        },
        { id: "b", label: "Nord", description: "Arctic blue-gray palette" },
        { id: "c", label: "an-agent-with-a-long-name", description: "Reviews" },
      ],
      "columns",
    );

    const at = lines.findIndex((line) => line.includes("Solarized Dark"));
    expect(lines[at]).toMatch(first);
    expect(lines[at + 1]).toMatch(/Nord +Arctic blue-gray palette/);
    expect(lines[at + 2]).toContain("an-agent-with-a-long-name  Reviews");
  },
);
