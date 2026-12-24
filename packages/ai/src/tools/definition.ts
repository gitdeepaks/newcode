import { tool } from "ai";
import type { z } from "zod";
import type { Diagnostics } from "../diagnostics/diagnostics";
import type { FileReads } from "../edits/file-reads";
import type { Sandbox } from "../sandbox/sandbox";
import type { BackgroundCommands } from "./background-commands";
import type { AskUser } from "./question";
import type { RunTask } from "./task";

export type ToolSpec<TInput = unknown, TOutput = unknown> = {
  description: string;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  providerOptions?: Parameters<typeof tool>[0]["providerOptions"];
  /**
   * What the model reads of the output, if not all of it as JSON. A method,
   * so that every spec is a `ToolSpec` (methods compare their parameters
   * both ways).
   */
  toModelOutput?(output: TOutput): string;
};

export type ToolSpecMap = Record<string, ToolSpec>;

export type ToolInput<TSpec extends ToolSpec> =
  TSpec extends ToolSpec<infer TInput, unknown> ? TInput : never;
export type ToolOutput<TSpec extends ToolSpec> =
  TSpec extends ToolSpec<unknown, infer TOutput> ? TOutput : never;

export type AiToolMap<TSpecs extends ToolSpecMap> = {
  [K in keyof TSpecs]: unknown;
};

/** How whoever runs one tool call follows it, and stops it. */
export type ToolCallWatch = {
  /** Ends the call early, with what it has so far. */
  signal?: AbortSignal | undefined;
  /** What a command prints, as it comes. */
  onOutput?: ((text: string) => void) | undefined;
  /** The call's own id, for what goes on for as long as it runs. */
  toolCallId?: string | undefined;
};

/** What a tool has to know besides its input. */
export type ToolOptions = ToolCallWatch & {
  /** Variables of their environment that `bash` may see, by name. */
  passEnv?: readonly string[];
  /** Where `bash` runs. As it is when not given. */
  sandbox?: Sandbox;
  /**
   * What the model has seen of each file this Session. Edits refuse a file
   * it hasn't seen as it is now. Without it, nothing is checked.
   */
  reads?: FileReads;
  /** Keeps what `bash` leaves running. Without it, `bash` can't. */
  background?: BackgroundCommands;
  /** Finds type errors. Without it, edits don't report any. */
  diagnostics?: Diagnostics;
  /** Puts `question` to the user. Without it, the model decides itself. */
  askUser?: AskUser;
  /** Runs a subagent. Without it, `task` can't. */
  runTask?: RunTask;
};

export type ToolHandler<TSpec extends ToolSpec> = (
  workspaceRoot: string,
  input: unknown,
  options?: ToolOptions,
) => Promise<ToolOutput<TSpec>>;

export type ToolHandlerMap<TSpecs extends ToolSpecMap> = {
  [K in keyof TSpecs]: ToolHandler<TSpecs[K]>;
};

export type ToolRunner<TSpec extends ToolSpec> = (
  workspaceRoot: string,
  input: ToolInput<TSpec>,
  options?: ToolOptions,
) => Promise<ToolOutput<TSpec>>;

export function defineAiTool<TSpec extends ToolSpec>(spec: TSpec) {
  const { description, inputSchema, outputSchema, providerOptions } = spec;
  return tool({
    description,
    inputSchema,
    outputSchema,
    ...(providerOptions === undefined ? {} : { providerOptions }),
    ...(spec.toModelOutput === undefined
      ? {}
      : {
          toModelOutput: ({ output }: { output: unknown }) =>
            modelOutputFor(spec, output),
        }),
  });
}

/**
 * What the model reads of a tool's output: the spec's text where it has
 * one, the output as JSON otherwise. Stored outputs from before a change to
 * the schema go as they are.
 */
export function modelOutputFor(
  spec: ToolSpec,
  output: unknown,
): { type: "text"; value: string } | { type: "json"; value: Json } {
  const parsed = spec.outputSchema.safeParse(output);
  return spec.toModelOutput !== undefined && parsed.success
    ? { type: "text", value: spec.toModelOutput(parsed.data) }
    : jsonOutput(output);
}

export function jsonOutput(output: unknown): { type: "json"; value: Json } {
  return { type: "json", value: toJson(output) };
}

type Json =
  | null
  | string
  | number
  | boolean
  | Json[]
  | { [key: string]: Json | undefined };

function toJson(value: unknown): Json {
  const parsed: unknown = JSON.parse(JSON.stringify(value ?? null));
  return isJson(parsed) ? parsed : null;
}

function isJson(value: unknown): value is Json {
  return value !== undefined;
}

export function defineToolHandler<TInput, TOutput>(
  spec: ToolSpec<TInput, TOutput>,
  runner: ToolRunner<ToolSpec<TInput, TOutput>>,
): ToolHandler<ToolSpec<TInput, TOutput>> {
  return async function toolHandler(workspaceRoot, input, options) {
    const parsedInput = spec.inputSchema.parse(input);
    const output = await runner(workspaceRoot, parsedInput, options);
    return spec.outputSchema.parse(output);
  };
}
