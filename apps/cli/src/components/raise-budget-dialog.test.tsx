import { afterEach, expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { ThemeProvider } from "../lib/theme";
import { TuiLayerManagerProvider } from "../lib/tui-layer-manager";
import { DialogProvider, useDialog } from "./dialog";
import { PromptTextArea } from "./prompt-text-area";
import { RaiseBudgetDialog } from "./raise-budget-dialog";

type Rendered = Awaited<ReturnType<typeof testRender>>;
let rendered: Rendered | undefined;

afterEach(() => {
  act(() => rendered?.renderer.destroy());
  rendered = undefined;
});

/** A prompt that always runs into the session's budget. */
function Screen({ onRaise }: { onRaise: () => void }) {
  const { openDialog, closeDialog } = useDialog();
  return (
    <PromptTextArea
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
          title: "Session budget reached",
          content: (
            <RaiseBudgetDialog
              spentCredits={52}
              budgetCredits={50}
              raisedCredits={102}
              isFixRound={false}
              onConfirm={() => {
                closeDialog();
                onRaise();
              }}
            />
          ),
        })
      }
    />
  );
}

async function renderAtBudget(onRaise: () => void) {
  const screen = await testRender(
    <ThemeProvider>
      <TuiLayerManagerProvider>
        <DialogProvider>
          <Screen onRaise={onRaise} />
        </DialogProvider>
      </TuiLayerManagerProvider>
    </ThemeProvider>,
    { width: 100, height: 30 },
  );
  rendered = screen;
  await act(() => screen.mockInput.typeText("hello"));
  act(() => screen.mockInput.pressEnter());
  await screen.renderOnce();
  return screen;
}

test("enter raises the budget, once, and closes the dialog", async () => {
  let raised = 0;
  const screen = await renderAtBudget(() => {
    raised += 1;
  });
  expect(screen.captureCharFrame()).toContain("raise the budget to 102");

  act(() => screen.mockInput.pressEnter());
  await screen.renderOnce();

  expect(raised).toBe(1);
  expect(screen.captureCharFrame()).not.toContain("raise the budget");
});

test("typing doesn't reach the prompt behind the dialog", async () => {
  const screen = await renderAtBudget(() => {});

  await act(() => screen.mockInput.typeText("stray"));
  await screen.renderOnce();

  expect(screen.captureCharFrame()).not.toContain("stray");
});
