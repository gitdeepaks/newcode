import { z } from "zod";
import {
  availableCodingModels,
  type CodingModelId,
  savedCodingModelIdSchema,
} from "../models";
import { getModeConfig, modeRegistry } from "../modes";
import { subagentNames } from "../subagents/registry";
import { type ToolName, toolNameSchema, toolNames } from "../tools/specs";
import {
  type AgentDefinition,
  agentLimitsSchema,
  agentUses,
  MAX_DESCRIPTION_CHARS,
  MAX_PROMPT_CHARS,
} from "./agent-definition";
import {
  type DefinitionFile,
  type FileProblem,
  type FileSource,
  loadDefinitionFiles,
  type Problem,
  type UnreadFile,
} from "./definition-files";
import { plainLine } from "./plain-line";

/** An agent from an Agent File. Made by `loadAgents` only. */
export type LoadedAgent = {
  definition: AgentDefinition;
  /** Whose it is. A project's needs the user's yes: see `allowAgent`. */
  source: FileSource;
  /** As the user would name it: `.newcode/agents/reviewer.md`. */
  path: string;
  /** All of the file, for the user to read. Not safe to show as it is. */
  text: string;
  /** SHA-256 of the file's bytes. */
  digest: string;
  /** What became something else, such as a retired model. */
  notes: string[];
};

/** Names a file can't take. */
const BUILT_IN_NAMES = [
  ...modeRegistry.map(({ name }) => name),
  ...subagentNames,
];

const fieldsSchema = z.strictObject({
  description: z
    .string()
    .transform(plainLine)
    .pipe(z.string().min(1).max(MAX_DESCRIPTION_CHARS)),
  use: z.enum(agentUses).default("all"),
  tools: z.array(z.string()).min(1).optional(),
  model: z.string().optional(),
  permission: agentLimitsSchema.default({}),
});

/** What each field has to be, to say so. */
const FIELDS: Record<string, string> = {
  description: `text, of 1 to ${MAX_DESCRIPTION_CHARS} characters`,
  use: agentUses.join(", "),
  tools: "a list with at least one tool, such as [read_file, grep]",
  model: "the name of one model",
  permission: "`edit` and `bash`, which only limit it",
  "permission.edit":
    'a list of the only paths it may change, such as ["docs/**"]',
  "permission.bash":
    'a list of the only commands it may run, such as ["git log *"]',
};

/**
 * The agents from Agent Files: the user's, then the project's, each by name.
 * Never throws, and a file that can't be used never costs the others: it is in
 * `problems`. No two have the same name.
 *
 * It asks nothing. A project's file needs the user's yes before anything of it
 * is sent, its name included: see `allowAgent`.
 */
export async function loadAgents({
  userDir,
  workspaceRoot,
}: {
  /** The user's `~/.config/newcode`; null reads none. */
  userDir: string | null;
  /** Its `.newcode/agents` is read; null reads none. */
  workspaceRoot: string | null;
}): Promise<{
  agents: LoadedAgent[];
  problems: FileProblem[];
  unread: UnreadFile[];
}> {
  const { items, problems, unread } = await loadDefinitionFiles({
    kind: "agents",
    userDir,
    workspaceRoot,
    builtIn: new Map(
      BUILT_IN_NAMES.map((name) => [
        name,
        `newcode has an agent ${name} of its own. Give the file another name.`,
      ]),
    ),
    hiddenByUser: (name) =>
      `You have an agent ${name} of your own, so the project's isn't used.`,
    parse: toAgent,
  });
  return { agents: items, problems, unread };
}

function toAgent(file: DefinitionFile): LoadedAgent | Problem {
  const parsed = fieldsSchema.safeParse(file.fields);
  if (!parsed.success) {
    return badFields(file.fields, parsed.error);
  }
  const { description, use, permission: limits } = parsed.data;
  const tools = toTools(parsed.data.tools);
  if ("kind" in tools) {
    return tools;
  }
  const model = toModel(parsed.data.model);
  if ("kind" in model) {
    return model;
  }
  if (file.body.length > MAX_PROMPT_CHARS) {
    return {
      kind: "too_large",
      message: `Its text is ${file.body.length} characters, and ${MAX_PROMPT_CHARS} is the most.`,
    };
  }
  return {
    definition: {
      name: file.name,
      description,
      use,
      tools: tools.names,
      model: model.id,
      limits,
      prompt: file.body,
    },
    source: file.source,
    path: file.path,
    text: file.text,
    digest: file.digest,
    notes: model.notes,
  };
}

/** Left out, plan mode's: a file with only a prompt can't change anything. */
function toTools(
  asked: readonly string[] | undefined,
): { names: ToolName[] } | Problem {
  if (asked === undefined) {
    return { names: [...getModeConfig("plan").allowedTools] };
  }
  const unknown = asked.filter(
    (name) => !toolNameSchema.safeParse(name).success,
  );
  if (unknown.length > 0) {
    return {
      kind: "unknown_tool",
      message: `There is no tool ${unknown.join(", ")}. There are ${toolNames.join(", ")}.`,
    };
  }
  const names = toolNames.filter((name) => asked.includes(name));
  return names.every((name) => name === "apply_patch")
    ? {
        kind: "bad_field",
        message:
          "Only some models have apply_patch, so `tools` needs edit_file beside it.",
      }
    : { names };
}

/**
 * A name we don't know is said, since a silent stand-in would hide a typo. One
 * that we do is treated like a saved model: see `savedCodingModelIdSchema`.
 */
function toModel(
  asked: string | undefined,
): { id: CodingModelId | null; notes: string[] } | Problem {
  if (asked === undefined) {
    return { id: null, notes: [] };
  }
  const id = savedCodingModelIdSchema.safeParse(asked);
  if (!id.success) {
    return {
      kind: "unknown_model",
      message: `There is no model ${asked}. There are ${availableCodingModels.map((model) => model.id).join(", ")}. If it is a new one, update newcode.`,
    };
  }
  return {
    id: id.data,
    notes: id.data === asked ? [] : [`${asked} is now ${id.data}`],
  };
}

function badFields(fields: unknown, error: z.ZodError): Problem {
  const messages = error.issues.map((issue) => {
    const [first, second] = issue.path.map(String);
    if (issue.code === "unrecognized_keys") {
      return issue.keys.includes("mode") && first === undefined
        ? "`mode` is called `use` here: main, subagent or all."
        : `Unknown field: ${issue.keys.map((key) => (first === undefined ? key : `${first}.${key}`)).join(", ")}. ${
            first === undefined
              ? "There are description, use, tools, model and permission."
              : "There are permission.edit and permission.bash, and they only limit the agent."
          }`;
    }
    if (first === undefined) {
      return 'The part between the --- lines has to be fields, such as "description: …".';
    }
    const named = `${first}.${second}`;
    const field = named in FIELDS ? named : first;
    return first === "description" && !hasDescription(fields)
      ? "The description is missing."
      : `\`${field}\` has to be ${FIELDS[field] ?? "something else"}.`;
  });
  return { kind: "bad_field", message: [...new Set(messages)].join(" ") };
}

const hasDescription = (fields: unknown) =>
  typeof fields === "object" && fields !== null && "description" in fields;
