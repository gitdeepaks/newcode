import { realpathSync } from "node:fs";
import type { Checkpoints } from "../checkpoints/checkpoints";
import type { Diagnostics } from "../diagnostics/diagnostics";
import type { FileReads } from "../edits/file-reads";
import { getModeConfig, type Mode } from "../modes";
import type { Permissions } from "../permissions/permissions";
import type { Sandbox } from "../sandbox/sandbox";
import type { BackgroundCommands } from "./background-commands";
import type { ToolCallWatch, ToolOptions, ToolOutput } from "./definition";
import { withDiagnostics } from "./diagnostics-tool";
import type { AskUser } from "./question";
import { getCodingToolHandlersForMode } from "./registry";
import type { RepeatedCalls } from "./repeated-calls";
import { isToolName, type ToolName, type toolSpecs } from "./specs";
import type { RunTask } from "./task";

/** What a call says that was made, but stopped before it ran. */
export const STOPPED_BEFORE_RUN = "Not run. The user stopped the turn.";

/** What one call is run with. */
type CallOptions = ToolCallWatch & Pick<ToolOptions, "mayShow" | "programs">;

export type RunTool = {
  <T extends ToolName>(
    name: T,
    input: unknown,
    options?: CallOptions,
  ): Promise<ToolOutput<(typeof toolSpecs)[T]>>;
  (name: string, input: unknown, options?: CallOptions): Promise<unknown>;
};

// Capture the canonical (realpath'd) workspace root once at CLI startup.
// Runtimes get a `runTool(name, input)` closure with that root baked in;
// the resolver only needs to do a prefix check from here on.
export function createRunTool({
  workspaceRoot,
  mode,
  tools,
  sandbox,
  reads,
  background,
  diagnostics,
  askUser,
  runTask,
  getPassEnv = () => [],
  searchFilter,
}: {
  workspaceRoot: string;
  mode: Mode;
  /** Only these of the mode's tools, for a subagent or an agent from a file. */
  tools?: readonly ToolName[];
  /** Where `bash` runs (ADR-0017). */
  sandbox: Sandbox;
  /**
   * What the model has seen of each file. One for the whole Session: it
   * outlives a change of mode, which makes a new `runTool`.
   */
  reads: FileReads;
  /** Keeps what `bash` leaves running. Whoever makes it closes it. */
  background?: BackgroundCommands;
  /** Finds type errors. Whoever makes it closes it. */
  diagnostics?: Diagnostics;
  /** Puts the agent's questions to the user. Without it, none are asked. */
  askUser?: AskUser;
  /** Runs a subagent for `task`. Without it, that refuses. */
  runTask?: RunTask;
  /**
   * Variables of the user's environment that `bash` may see, by name. Read for
   * each command, so the user can add one without starting again.
   */
  getPassEnv?: () => readonly string[];
  /** Which files a search leaves out, asked for each call. */
  searchFilter?: Permissions["searchFilter"];
}): RunTool {
  const root = realpathSync(workspaceRoot);
  const toolHandlers = getCodingToolHandlersForMode(mode);

  function runTool<T extends ToolName>(
    name: T,
    input: unknown,
    options?: CallOptions,
  ): Promise<ToolOutput<(typeof toolSpecs)[T]>>;
  function runTool(
    name: string,
    input: unknown,
    options?: CallOptions,
  ): Promise<unknown>;
  async function runTool(
    name: string,
    input: unknown,
    options: CallOptions = {},
  ): Promise<unknown> {
    if (!isToolName(name)) {
      throw new Error(`Unknown tool: ${name}`);
    }

    if (tools !== undefined && !tools.includes(name)) {
      throw new Error(`Tool ${name} is not available to this agent`);
    }

    if (!(name in toolHandlers)) {
      throw new Error(`Tool ${name} is not available in ${mode} mode`);
    }

    const toolHandler = toolHandlers[name];
    if (!toolHandler) {
      throw new Error(`Tool ${name} is not available in ${mode} mode`);
    }

    return toolHandler(root, input, {
      ...options,
      passEnv: getPassEnv(),
      sandbox,
      reads,
      ...(searchFilter === undefined ? {} : { isKeptBack: searchFilter() }),
      ...(background === undefined ? {} : { background }),
      ...(diagnostics === undefined ? {} : { diagnostics }),
      ...(askUser === undefined ? {} : { askUser }),
      ...(runTask === undefined ? {} : { runTask }),
    });
  }

  return runTool;
}

/**
 * Runs the agent's tool calls: asks for permission, records what the tool
 * changes for `/undo`, looks for type errors in it, and tells the model when it
 * repeats itself. The only way to run one for the agent, so that none goes
 * around these. A command leaves the sandbox only where the permissions say so.
 */
export function createGuardedRunTool({
  checkpoints,
  permissions,
  repeatedCalls,
  askedBy = null,
  ...rest
}: Omit<Parameters<typeof createRunTool>[0], "searchFilter"> & {
  checkpoints: Pick<Checkpoints, "record">;
  permissions: Permissions;
  /**
   * Counts the calls of one agent, over all of its Turn's requests. Null for
   * commands that aren't an agent's, such as those in a slash command.
   */
  repeatedCalls: RepeatedCalls | null;
  /** The subagent the calls are from, for the user to see who asks. */
  askedBy?: string | null;
}): (name: string, input: unknown, watch?: ToolCallWatch) => Promise<unknown> {
  const options = { ...rest, searchFilter: permissions.searchFilter };
  const workspaceRoot = realpathSync(options.workspaceRoot);
  const inside = createRunTool(options);
  const outside = createRunTool({
    ...options,
    sandbox: {
      isOn: false,
      reason: "the user let this command out",
      ...(options.sandbox?.isOn === true ? { isLetOut: true } : {}),
    },
  });
  const { tools } = options;
  const allowedTools: readonly string[] = getModeConfig(
    options.mode,
  ).allowedTools.filter((tool) => tools === undefined || tools.includes(tool));

  async function runGuarded(
    name: string,
    input: unknown,
    watch: ToolCallWatch,
  ): Promise<unknown> {
    // A tool this mode lacks is refused by itself; there is nothing to ask.
    // Before recording: what the user saves while deciding is theirs.
    const {
      outsideSandbox,
      secrets = [],
      programs = [],
    } = allowedTools.includes(name)
      ? await permissions.check(name, input, askedBy)
      : { outsideSandbox: false };
    const { signal } = watch;
    if (signal?.aborted === true) {
      throw new Error(STOPPED_BEFORE_RUN);
    }
    // Only bash leaves: the git tools run their hooks in the sandbox anyway.
    const runTool = outsideSandbox && name === "bash" ? outside : inside;
    const output = await checkpoints.record(name, input, () =>
      runTool(name, input, { ...watch, mayShow: secrets, programs }),
    );
    // After recording too: what the user saves meanwhile is theirs.
    return withDiagnostics(
      {
        workspaceRoot,
        diagnostics: options.diagnostics,
        signal,
      },
      name,
      input,
      output,
    );
  }

  return async function runCounted(name, input, watch = {}) {
    const run = () => runGuarded(name, input, watch);
    return repeatedCalls === null
      ? run()
      : repeatedCalls.watch(name, input, run);
  };
}
