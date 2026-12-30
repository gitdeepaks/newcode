import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { DialogProvider, useDialog } from "../components/dialog";
import { ModelDialog } from "../components/model-dialog";
import { PromptTextArea } from "../components/prompt-text-area";
import { ThemeProvider } from "./theme";
import { TuiLayerManagerProvider, useTuiLayer } from "./tui-layer-manager";

type Rendered = Awaited<ReturnType<typeof testRender>>;
let rendered: Rendered | undefined;

afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

/** Like the home and chat screens: its own key layer around a prompt. */
function Screen() {
  const { openDialog, closeDialog } = useDialog();
  useTuiLayer({ onKey: () => false });
  return (
    <PromptTextArea
      clearOnSubmit
      agent={{
        mode: "build",
        name: null,
        mark: null,
        modelId: "claude-haiku-5-5",
        modelNote: null,
      }}
      takeAgent={() => ({ mode: "build", trusted: null, subagents: [] })}
      onRunCommand={async () => null}
      onSubmitPrompt={() =>
        openDialog({
          title: "Select model",
          content: (
            <ModelDialog
              activeModelId="gpt-6.2-sol"
              onSelect={() => {}}
              onClose={closeDialog}
            />
          ),
        })
      }
    />
  );
}

async function renderScreen() {
  const screen = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <Screen />
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width: 100, height: 30 },
  );
  rendered = screen;
  return {
    async type(text: string) {
      await act(() => screen.mockInput.typeText(text));
      await screen.renderOnce();
      return screen.captureCharFrame();
    },
    async enter() {
      act(() => screen.mockInput.pressEnter());
      await screen.renderOnce();
      return screen.captureCharFrame();
    },
  };
}

test("the prompt takes typing without a click", async () => {
  const screen = await renderScreen();

  expect(await screen.type("hello")).toContain("hello");
});

test("a dialog's search takes typing from the prompt, then gives it back", async () => {
  const screen = await renderScreen();
  await screen.type("open");
  expect(await screen.enter()).toContain("Select model");

  const filtered = await screen.type("haiku");
  expect(filtered).toContain("Claude Haiku 5.5");
  expect(filtered).not.toContain("GPT-6.2 Sol");

  expect(await screen.enter()).not.toContain("Select model");
  const prompt = await screen.type("back again");
  expect(prompt).toContain("back again");
  expect(prompt).not.toContain("haiku");
});
