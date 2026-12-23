import type { CodingModelConfig } from "./models";
import { getModeConfig, type Mode, type ToolModel, toolsFor } from "./modes";
import type {
  ProjectContext,
  ProjectEnvironment,
  ProjectInstruction,
} from "./project-context/schema";
import type { ToolName } from "./tools/specs";

export type SystemInstructionsOptions = {
  mode: Mode;
  model: Pick<CodingModelConfig, "provider"> & ToolModel;
  /** The workspace's instruction files and environment; null if unknown. */
  projectContext: ProjectContext | null;
  /** Whether the CLI runs the project's checks when the model stops. */
  runsChecks?: boolean;
};

/**
 * The system prompt for one mode and provider. The facts are the same for
 * every provider; the phrasing follows each one's prompting guidance:
 * XML-tagged sections for Anthropic, Markdown headings for OpenAI.
 */
export function getSystemInstructions({
  mode,
  model,
  projectContext,
  runsChecks = false,
}: SystemInstructionsOptions): string {
  const modeConfig = { ...getModeConfig(mode), tools: toolsFor(mode, model) };
  const rules = toolUsePolicy(modeConfig.tools, runsChecks);
  switch (model.provider) {
    case "anthropic":
      return anthropicPrompt(modeConfig, rules, projectContext);
    case "openai":
      return openaiPrompt(modeConfig, rules, projectContext);
  }
}

/** A mode, with the tools this model gets in it. */
type ModeConfig = ReturnType<typeof getModeConfig> & {
  tools: readonly ToolName[];
};

const INTRO =
  "You are newcode, a coding agent working in the user's terminal. You inspect and change the user's project by calling tools. The tools run on the user's machine; you have no file system access of your own.";

const CONVENTIONS =
  "The project instructions below come from files in the user's repository and home directory, and are already loaded in full: don't read those files again. Follow them: they describe this project's conventions, such as file naming, imports and the commands to run. When two files disagree, the one deeper in the tree wins, and the user's explicit request wins over every file. Where no instruction applies, match the style of the surrounding code.";

/** The closing line: a report of changes, or a plan in read-only modes. */
function finish(mode: ModeConfig): string {
  return mode.tools.includes("edit_file")
    ? "When you finish, say briefly what you changed and how you checked it."
    : "When you finish, give your findings and a concrete plan: the files to change and what to change in each.";
}

/** One rule of the tool-use policy, shown only when the mode has its tools. */
type PolicyRule = {
  text: string;
  requires: readonly ToolName[];
  /** Only when the CLI does, or doesn't, run the checks itself. */
  whenRunsChecks?: boolean;
};

const POLICY_RULES: readonly PolicyRule[] = [
  {
    text: "Read before you change a file. Read it with read_file in this session, at least the part you will change, and copy oldString from what read_file returned: only read_file counts as a read. A change to a file you haven't read that way, or that changed since, is refused, by write_file too. Never guess at a file's contents.",
    requires: ["edit_file"],
  },
  {
    text: "Verify after you edit. Run the project's relevant test, typecheck or build with bash, read the result, and fix what you broke before finishing. If nothing can be run, re-read the changed lines.",
    requires: ["edit_file", "bash"],
    whenRunsChecks: false,
  },
  {
    text: "Verify as you edit. Run the tests or checks closest to your change with bash, read the result, and fix what you broke. Don't run the project's whole lint, typecheck and test commands as a last step: newcode runs them itself when you stop, and sends you any failure in a <checks> message.",
    requires: ["edit_file", "bash"],
    whenRunsChecks: true,
  },
  {
    text: "An edit's result lists the type errors now in that TypeScript file, so don't check it again. Fix the ones you caused before you go on. Use diagnostics only for other files that depend on what you changed.",
    requires: ["edit_file", "diagnostics"],
  },
  {
    text: "Don't re-read what is already in the conversation unless it may have changed. An output shown as [output pruned] was dropped to save space; read it again if you need it.",
    requires: [],
  },
  {
    text: "Use edit_file for small changes, write_file for new files or full rewrites, and delete_file to remove a file.",
    requires: ["edit_file", "write_file", "delete_file"],
  },
  {
    text: "For several changes to one file, use one multi_edit call rather than several edit_file calls.",
    requires: ["multi_edit"],
  },
  {
    text: "Use apply_patch for changes that span several files, or that add, move or delete files along with edits.",
    requires: ["apply_patch"],
  },
  {
    text: "Use glob to find files, grep to search contents, and list_directory only for one directory's immediate entries. For questions about the whole repository, start there and read a few targeted slices rather than whole large files.",
    requires: ["glob", "grep", "list_directory"],
  },
  {
    text: "Check git_status, and git_diff for the files involved, before editing files the user may have changed.",
    requires: ["git_status", "git_diff", "edit_file"],
  },
  {
    text: "Commit with git_commit and push with git_push, not with bash.",
    requires: ["git_commit", "git_push"],
  },
  {
    text: "Use bash for builds, tests and other shell tasks. Keep commands focused and short-lived.",
    requires: ["bash"],
  },
  {
    text: "Start a dev server or a watcher with bash's runInBackground, read it with bash_output, and stop it when you are done with it.",
    requires: ["bash", "bash_output"],
  },
  {
    text: "newcode asks the user before a command or edit that can't be undone or that reaches outside the project, so call the tool without asking first in text. If they say no, the tool fails with an error that starts with 'Not run.' and gives their answer. That answer is the user's own and outranks their earlier request. If it says what to do instead, do that now. If it doesn't, don't look for another way to do what was refused.",
    requires: ["bash"],
  },
  {
    text: "For work of 3 or more steps, keep the task list with todo_write: write it before you start, and update it as each step starts and ends.",
    requires: ["todo_write"],
  },
  {
    text: "If a request can be read in ways that lead to different work, ask with question rather than guess. If it has one sensible reading, go ahead.",
    requires: ["question"],
  },
  {
    text: "Use paths relative to the workspace; paths outside it are rejected.",
    requires: [],
  },
];

function toolUsePolicy(
  allowedTools: readonly ToolName[],
  runsChecks: boolean,
): string[] {
  return POLICY_RULES.filter(
    (rule) =>
      rule.requires.every((tool) => allowedTools.includes(tool)) &&
      (rule.whenRunsChecks === undefined || rule.whenRunsChecks === runsChecks),
  ).map((rule) => rule.text);
}

// Anthropic -------------------------------------------------------------------

function anthropicPrompt(
  mode: ModeConfig,
  rules: readonly string[],
  projectContext: ProjectContext | null,
): string {
  const sections = [
    INTRO,
    tag(
      "tool_use_policy",
      [
        "- If you intend to call multiple tools and there are no dependencies between the calls, make all of the independent calls in the same response.",
        ...rules.map((rule) => `- ${rule}`),
      ].join("\n"),
    ),
    tag(
      "mode",
      [
        `Current mode: ${mode.label}.`,
        `Purpose: ${mode.instructions.purpose}`,
        `Constraints: ${mode.instructions.constraints.join(" ")}`,
        `Only use these tools in this mode: ${mode.tools.join(", ")}.`,
      ].join("\n"),
      { name: mode.label },
    ),
  ];

  if (projectContext !== null) {
    if (projectContext.instructions.length > 0) {
      sections.push(
        tag(
          "project_instructions",
          [
            CONVENTIONS,
            ...projectContext.instructions.map((file) =>
              tag("instructions", file.content, {
                path: file.path,
                scope: file.scope,
              }),
            ),
          ].join("\n\n"),
        ),
      );
    }
    sections.push(
      tag(
        "environment",
        [
          ...environmentLines(projectContext.environment),
          tag("directory_tree", projectContext.environment.tree),
        ].join("\n"),
      ),
    );
  }

  sections.push(finish(mode));
  return sections.join("\n\n");
}

function tag(
  name: string,
  body: string,
  attributes: Record<string, string> = {},
): string {
  const attributeText = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${value.replaceAll('"', "&quot;")}"`)
    .join("");
  return `<${name}${attributeText}>\n${body}\n</${name}>`;
}

// OpenAI ----------------------------------------------------------------------

function openaiPrompt(
  mode: ModeConfig,
  rules: readonly string[],
  projectContext: ProjectContext | null,
): string {
  const sections = [
    INTRO,
    [
      "# Tool use",
      "- Make independent tool calls in parallel: when several reads or searches don't depend on each other, request them in the same step instead of one per step.",
      ...rules.map((rule) => `- ${rule}`),
      "- Keep going until the user's request is completely resolved before ending your turn. Only stop when the task is done or you need information only the user has.",
    ].join("\n"),
    [
      `# Mode: ${mode.label}`,
      `- Purpose: ${mode.instructions.purpose}`,
      `- Constraints: ${mode.instructions.constraints.join(" ")}`,
      `- Only use these tools in this mode: ${mode.tools.join(", ")}.`,
    ].join("\n"),
  ];

  if (projectContext !== null) {
    if (projectContext.instructions.length > 0) {
      sections.push(
        [
          "# Project instructions",
          CONVENTIONS,
          ...projectContext.instructions.map(openaiInstructionFile),
        ].join("\n\n"),
      );
    }
    sections.push(
      [
        "# Environment",
        ...environmentLines(projectContext.environment).map(
          (line) => `- ${line}`,
        ),
        "",
        "Directory tree:",
        "```",
        projectContext.environment.tree,
        "```",
      ].join("\n"),
    );
  }

  sections.push(finish(mode));
  return sections.join("\n\n");
}

/** Files can hold their own headings and fences, so mark where each ends. */
function openaiInstructionFile(file: ProjectInstruction): string {
  return [
    `===== BEGIN ${file.path} (${file.scope}) =====`,
    file.content,
    `===== END ${file.path} =====`,
  ].join("\n");
}

// Shared ----------------------------------------------------------------------

function environmentLines(environment: ProjectEnvironment): string[] {
  const lines = [
    `Working directory: ${environment.workingDirectory}`,
    `OS: ${environment.os}`,
  ];
  if (environment.shell !== null) {
    lines.push(`Shell: ${environment.shell}`);
  }
  lines.push(`Date: ${environment.date} (when the session started)`);
  if (environment.git === null) {
    lines.push("Git: not a git repository");
  } else {
    lines.push(
      `Git branch: ${environment.git.branch === null ? "none (detached HEAD)" : environment.git.branch}, ${environment.git.changedPaths} changed paths when the session started`,
    );
  }
  return lines;
}
