import { describe, expect, test } from "bun:test";
import { type CodingModelId, codingModelIds } from "../models";
import { toolNames } from "../tools/specs";
import {
  type AgentDefinition,
  agentModel,
  agentSchema,
  agentTools,
  baseModeOf,
} from "./agent-definition";

const DEFINITION: AgentDefinition = {
  name: "reviewer",
  description: "Reviews changes",
  use: "all",
  tools: ["read_file", "grep"],
  model: null,
  limits: {},
  prompt: "Review.",
};

const custom = (definition: object, source = "project") => ({
  kind: "custom",
  source,
  definition: { ...DEFINITION, ...definition },
});

describe("agentModel", () => {
  /** By price, from the cheapest, in groups that cost the same. */
  const RANKS: Record<string, CodingModelId[][]> = {
    openai: [
      ["gpt-6-luna"],
      ["gpt-6.1-terra"],
      ["gpt-6.2-sol"],
      ["gpt-6.3-astra"],
    ],
    anthropic: [
      ["claude-haiku-5-5"],
      ["claude-sonnet-5-5"],
      ["claude-opus-5-5"],
    ],
  };
  const placeOf = (id: CodingModelId) => {
    for (const [provider, ranks] of Object.entries(RANKS)) {
      const rank = ranks.findIndex((group) => group.includes(id));
      if (rank !== -1) {
        return { provider, rank };
      }
    }
    throw new Error(`Add ${id} to the ranks`);
  };
  const pairs = codingModelIds.flatMap((asked) =>
    codingModelIds.map((users) => [asked, users] as const),
  );

  test.each(pairs)(
    "a project's file asks for %s, the user has %s",
    (asked, users) => {
      const own = placeOf(asked);
      const selected = placeOf(users);
      const isFine =
        own.provider === selected.provider && own.rank <= selected.rank;
      const { modelId, note } = agentModel(
        agentSchema.parse(custom({ model: asked })),
        users,
      );
      expect(modelId).toBe(isFine ? asked : users);
      expect(note === null).toBe(isFine);
    },
  );

  test("the user's own file may name any, and without a name it is the user's", () => {
    expect(
      agentModel(
        agentSchema.parse(custom({ model: "claude-opus-5-5" }, "user")),
        "gpt-6-luna",
      ),
    ).toEqual({ modelId: "claude-opus-5-5", note: null });
    expect(agentModel(agentSchema.parse(custom({})), "gpt-6-luna")).toEqual({
      modelId: "gpt-6-luna",
      note: null,
    });
  });
});

describe("the base mode", () => {
  test("is plan only while plan has every tool", () => {
    expect(baseModeOf(["read_file", "task"])).toBe("plan");
    expect(baseModeOf(["read_file", "bash"])).toBe("build");
    expect(baseModeOf(["bash_output"])).toBe("build");
  });

  test("an agent gets its own tools, for the model and the CLI there are", () => {
    const all = { tools: [...toolNames] };
    const codex = { capabilities: { applyPatch: true } };
    const claude = { capabilities: { applyPatch: false } };
    expect(agentTools(all, codex, { runsSubagents: true })).toHaveLength(
      toolNames.length,
    );
    expect(agentTools(all, claude)).not.toContain("apply_patch");
    expect(agentTools(all, codex)).not.toContain("task");
    expect(agentTools({ tools: ["grep", "read_file"] })).toEqual([
      "read_file",
      "grep",
    ]);
  });
});

describe("a definition changed by hand", () => {
  test.each([
    ["a tool there isn't", { tools: ["read_file", "web"] }],
    ["a tool named like a part of an object", { tools: ["constructor"] }],
    ["no tools", { tools: [] }],
    ["a longer prompt", { prompt: "x".repeat(12_001) }],
    ["a longer description", { description: "x".repeat(201) }],
    ["a model there isn't", { model: "gpt-99" }],
    ["another name", { name: "Re viewer" }],
    ["a permission", { limits: { allow: ["*"] } }],
    ["another field", { permission: "allow" }],
    // The database can't store these two.
    ["a NUL in a limit", { limits: { edit: ["docs/\0**"] } }],
    ["half a character in a limit", { limits: { bash: ["ls \ud800"] } }],
    ["a NUL in the prompt", { prompt: "Review.\0" }],
    ["half a character in the description", { description: "a \udc00" }],
  ])("%s is refused", (_, change) => {
    expect(agentSchema.safeParse(custom({})).success).toBe(true);
    expect(agentSchema.safeParse(custom(change)).success).toBe(false);
  });
});
