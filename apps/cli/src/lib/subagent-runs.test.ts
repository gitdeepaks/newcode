import { expect, test } from "bun:test";
import type { SubagentProgress } from "newcode-ai/client";
import { createSubagentRuns } from "./subagent-runs";

const progress = (sessionId: string): SubagentProgress => ({
  task: { agent: "explore", description: "d", prompt: "p" },
  sessionId,
  messages: [],
});

test("tells the screen of many updates once, and forgets one that ended", async () => {
  const runs = createSubagentRuns();
  let draws = 0;
  const unsubscribe = runs.subscribe(() => {
    draws += 1;
  });

  runs.update("call_1", progress("first"));
  runs.update("call_1", progress("latest"));
  runs.update("call_2", progress("other"));
  await Bun.sleep(150);

  expect(draws).toBe(1);
  expect(runs.of("call_1")?.sessionId).toBe("latest");
  expect(runs.of("call_2")?.sessionId).toBe("other");

  runs.end("call_1", null);
  await Bun.sleep(150);
  expect(runs.of("call_1")).toBeUndefined();
  expect(draws).toBe(2);
  unsubscribe();
});
