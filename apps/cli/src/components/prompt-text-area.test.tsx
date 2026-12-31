import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { ThemeProvider } from "../lib/theme";
import { TuiLayerManagerProvider } from "../lib/tui-layer-manager";
import { DialogProvider } from "./dialog";
import { PromptTextArea } from "./prompt-text-area";

type Rendered = Awaited<ReturnType<typeof testRender>>;
let rendered: Rendered | undefined;

afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

async function renderPrompt(height: number) {
  const screen = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <box flexDirection="column" height="100%">
            <box flexGrow={1} />
            <PromptTextArea
              agent={{
                mode: "build",
                name: null,
                mark: null,
                modelId: "gpt-6-luna",
                modelNote: null,
              }}
              takeAgent={() => ({
                mode: "build",
                trusted: null,
                subagents: [],
              })}
              onRunCommand={async () => null}
              onSubmitPrompt={() => {}}
            />
          </box>
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width: 100, height },
  );
  rendered = screen;
  await screen.renderOnce();
  return screen;
}

async function paste(screen: Rendered, text: string) {
  await act(() => screen.mockInput.pasteBracketedText(text));
  await screen.renderOnce();
  await screen.renderOnce();
  return screen.captureCharFrame();
}

const lines = (count: number) =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}.`).join("\n");

test("the prompt grows with what is typed, up to a third of the screen", async () => {
  const screen = await renderPrompt(30);

  const few = await paste(screen, lines(6));
  for (let line = 1; line <= 6; line++) {
    expect(few).toContain(`line ${line}.`);
  }

  const many = await paste(screen, `\n${lines(40)}`);
  expect(many.match(/line \d+\./g)).toHaveLength(10);
  expect(many).toContain("line 40.");
});

test("the list of commands stays above the prompt when it has grown", async () => {
  const screen = await renderPrompt(40);
  await act(() => screen.mockInput.typeText("/"));
  await screen.renderOnce();
  await screen.renderOnce();
  const frame = screen.captureCharFrame().split("\n");
  const prompt = frame.findLastIndex((line) => /│ \/ /.test(line));
  const command = frame.findLastIndex((line) => /\/\w+ {2,}/.test(line));
  expect(command).toBeGreaterThan(0);
  expect(command).toBeLessThan(prompt);
  // And next to it.
  expect(prompt - command).toBeLessThan(5);
});

test("the provider is written as it writes its name", async () => {
  const screen = await renderPrompt(30);
  expect(screen.captureCharFrame()).toContain("OpenAI");
});
