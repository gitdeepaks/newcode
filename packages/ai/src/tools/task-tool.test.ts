import { expect, test } from "bun:test";
import { asSchema } from "ai";
import { listedSubagentsSchema } from "../subagents/subagent";
import { taskInput, toolSpecs } from "./specs";
import { taskTool } from "./task-tool";

async function accepts(tool: ReturnType<typeof taskTool>, agent: string) {
  const { jsonSchema } = asSchema(tool.inputSchema);
  return JSON.stringify(await jsonSchema).includes(`"${agent}"`);
}

test("a model can name newcode's subagents and the listed ones, no others", async () => {
  const plain = taskTool();
  expect(plain.description).toBe(toolSpecs.task.description);
  expect(await accepts(plain, "explore")).toBe(true);
  expect(await accepts(plain, "reviewer")).toBe(false);

  const listed = taskTool([{ name: "reviewer", description: "Finds bugs" }]);
  expect(await accepts(listed, "general")).toBe(true);
  expect(await accepts(listed, "reviewer")).toBe(true);
  expect(await accepts(listed, "stranger")).toBe(false);
  expect(listed.description).toEndWith("\n- `reviewer`: Finds bugs");
});

test("a stored call can name any", () => {
  const input = { agent: "gone", description: "d", prompt: "p" };
  expect(taskInput.parse(input)).toEqual(input);
});

test.each([
  ["more than 20", Array(21).fill({ name: "a", description: "x" })],
  ["newcode's own name", [{ name: "general", description: "x" }]],
  ["a bad name", [{ name: "a\nb", description: "x" }]],
  ["a long description", [{ name: "a", description: "x".repeat(201) }]],
  ["more than it needs", [{ name: "a", description: "x", prompt: "x" }]],
])("a request can't list %s", (_name, list) => {
  expect(listedSubagentsSchema.safeParse(list).success).toBe(false);
});
