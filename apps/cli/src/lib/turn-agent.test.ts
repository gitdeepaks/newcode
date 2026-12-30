import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type LoadedAgent, loadAgents, trustedOnly } from "newcode-ai/client";
import { type MainAgent, subagentsFor, whyNotSubagent } from "./turn-agent";

let userDir: string;

beforeEach(async () => {
  userDir = await mkdtemp(join(tmpdir(), "newcode-turn-agent-"));
});

afterEach(() => rm(userDir, { recursive: true, force: true }));

/** The user's own agents, from real files. */
async function load(files: Record<string, string>) {
  for (const [name, fields] of Object.entries(files)) {
    await Bun.write(
      join(userDir, `agents/${name}.md`),
      `---\ndescription: ${name}\n${fields}---\nWork.\n`,
    );
  }
  const { agents, problems } = await loadAgents({
    userDir,
    workspaceRoot: null,
  });
  expect(problems).toEqual([]);
  const named = (name: string): LoadedAgent => {
    const found = agents.find(({ definition }) => definition.name === name);
    if (found === undefined) {
      throw new Error(`${name} didn't load`);
    }
    return found;
  };
  const trusted = (...names: string[]) =>
    trustedOnly(names.map(named), () => []);
  const workingAs = (name: string): MainAgent => ({
    mode: "plan",
    trusted: trusted(name)[0] ?? null,
  });
  return { named, trusted, workingAs };
}

const namesOf = (list: ReturnType<typeof subagentsFor>) =>
  list.map(({ file }) => file.definition.name);

test("an agent isn't offered itself, unless the user asks for it", async () => {
  const { trusted, workingAs } = await load({ okapi: "", zebra: "" });
  const both = trusted("okapi", "zebra");
  expect(namesOf(subagentsFor(workingAs("okapi"), both, []))).toEqual([
    "zebra",
  ]);
  expect(
    namesOf(subagentsFor(workingAs("okapi"), both, trusted("okapi"))),
  ).toEqual(["okapi", "zebra"]);
  expect(
    namesOf(subagentsFor({ mode: "build", trusted: null }, both, [])),
  ).toEqual(["okapi", "zebra"]);
});

test("the user is told why one can't be started, not what the model should do", async () => {
  const { named, workingAs } = await load({
    fixer: "tools: [write_file]\n",
    okapi: "",
  });
  expect(whyNotSubagent(named("fixer"), workingAs("okapi"))).toBe(
    "fixer isn't available in plan mode.",
  );
  expect(
    whyNotSubagent(named("fixer"), { ...workingAs("okapi"), mode: "build" }),
  ).toBe(
    'The agent "okapi" has no write_file, so it can\'t start fixer, which has.',
  );
});
