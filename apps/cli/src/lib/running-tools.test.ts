import { expect, test } from "bun:test";
import { createRunningTools } from "./running-tools";

/** What the screen shows after a command has printed `chunks`. */
async function shownAfter(...chunks: string[]): Promise<string> {
  const tools = createRunningTools();
  const redrawn = Promise.withResolvers<void>();
  tools.subscribe(redrawn.resolve);
  const watch = tools.watch("call");
  for (const chunk of chunks) {
    watch.onOutput?.(chunk);
  }
  await redrawn.promise;
  return tools.tailOf("call");
}

test("shows the last 15 lines, also one that isn't complete", async () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
  expect(await shownAfter(lines.join("\n"))).toBe(lines.slice(-15).join("\n"));
});

test("shows a progress display as a terminal would, without its colours", async () => {
  expect(
    await shownAfter(
      "\u001b[32mInstalling\u001b[0m\r\n",
      "10%\r",
      "50%\r",
      "90%\r",
    ),
  ).toBe("Installing\n90%");
});

test("draws once for many chunks, however fast they come", async () => {
  const tools = createRunningTools();
  let redraws = 0;
  tools.subscribe(() => {
    redraws += 1;
  });
  const watch = tools.watch("call");
  for (let i = 0; i < 1_000; i++) {
    watch.onOutput?.(`${i}\n`);
  }
  await Bun.sleep(250);

  expect(redraws).toBe(1);
  expect(tools.tailOf("call")).toEndWith("998\n999");
});

test("stops the calls that run, and forgets those that are done", () => {
  const tools = createRunningTools();
  const done = tools.watch("done");
  const running = tools.watch("running");
  done.done();

  tools.stop();

  expect(running.signal?.aborted).toBe(true);
  expect(done.signal?.aborted).toBe(false);
  expect(tools.tailOf("done")).toBe("");
});
