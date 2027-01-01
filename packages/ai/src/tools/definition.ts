import { jsonSchema, tool, zodSchema } from "ai";
import type { z } from "zod";
import type { Diagnostics } from "../diagnostics/diagnostics";
import type { FileReads } from "../edits/file-reads";
import type { Sandbox } from "../sandbox/sandbox";
import type { BackgroundCommands } from "./background-commands";
import { repeatWarningOf } from "./model-output";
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
  /**
   * Which files a search leaves out, by absolute path. Without it, those that
   * may hold secrets.
   */
  isKeptBack?: (file: string) => boolean;
  /**
   * Files that this call may show though the sandbox marked them as secrets,
   * by absolute path. Without it, none.
   */
  mayShow?: readonly string[];
  /**
   * The programs of the project's that git may start for this call, by their
   * digests: the user knows of these. Null when they can't be known, and the
   * user said yes. Without it, nothing is checked.
   */
  programs?: readonly string[] | null;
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

/**
 * A tool's input as the model gets it. The SDK's schema has its version and
 * the largest safe integer, which say nothing to a model but are paid for in
 * every request: about 430 tokens over the tools of Build mode.
 */
function inputSchemaFor<TInput>(schema: z.ZodType<TInput>) {
  const { jsonSchema: full, validate } = zodSchema(schema);
  return jsonSchema<TInput>(
    async () => {
      const sent: Awaited<typeof full> = JSON.parse(
        JSON.stringify(await full, withoutBoilerplate),
      );
      return sent;
    },
    validate === undefined ? {} : { validate },
  );
}

function withoutBoilerplate(key: string, value: unknown): unknown {
  return key === "$schema" || value === Number.MAX_SAFE_INTEGER
    ? undefined
    : value;
}

export function defineAiTool<TSpec extends ToolSpec>(spec: TSpec) {
  const { description, inputSchema, outputSchema, providerOptions } = spec;
  return tool({
    description,
    inputSchema: inputSchemaFor(inputSchema),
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
  if (spec.toModelOutput === undefined || !parsed.success) {
    // With the warning, if there is one: it is a field like the others.
    return jsonOutput(output);
  }
  const text = spec.toModelOutput(parsed.data);
  const warning = repeatWarningOf(output);
  return {
    type: "text",
    value: warning === null ? text : `${text}\n\n${warning}`,
  };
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
