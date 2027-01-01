import { z } from "zod";

/** What the scripted model does in one step of a turn. */
const stepSchema = z.object({
  text: z.string().optional(),
  calls: z
    .array(
      z.object({
        tool: z.string(),
        input: z.unknown().optional(),
        /** Sent as it is, for input that isn't valid JSON. */
        raw: z.string().optional(),
      }),
    )
    .optional(),
  /** Before the reply starts. */
  delayMs: z.number().optional(),
  /** Between the parts of the reply. */
  chunkMs: z.number().optional(),
  /** Answers with this status instead. */
  status: z.number().optional(),
  /** Breaks the connection in the middle of the reply. */
  cut: z.boolean().optional(),
  /** Goes silent in the middle of the reply. */
  hang: z.boolean().optional(),
  usage: z
    .object({
      input: z.number(),
      output: z.number(),
      cacheRead: z.number().optional(),
    })
    .optional(),
  stop: z.string().optional(),
  /** Does this step again and again instead of ending. */
  loop: z.boolean().optional(),
});
export type Step = z.input<typeof stepSchema>;

/**
 * What the model does, by name. A message with `[[name]]` in it is answered
 * by the steps of that name, one for each request of its turn; one without is
 * echoed.
 */
export const scriptsSchema = z.record(z.string(), z.array(stepSchema));
export type Scripts = Record<string, Step[]>;

/** Something that goes wrong on the way, for the next `times` requests. */
const faultSchema = z.object({
  /** A part of `METHOD /path`, or `model:chat`, `model:title` and so on. */
  match: z.string(),
  times: z.number().default(1),
  status: z.number().optional(),
  body: z.string().optional(),
  delayMs: z.number().optional(),
  /** Never answers. */
  hang: z.boolean().optional(),
  /** Breaks the connection after so many bytes of the answer. */
  cutAfterBytes: z.number().optional(),
});
export type Fault = z.input<typeof faultSchema>;
export type TakenFault = z.output<typeof faultSchema>;

export const controlSchema = z.object({
  scripts: scriptsSchema.optional(),
  faults: z.array(faultSchema).optional(),
  signedOut: z.boolean().optional(),
  credits: z.number().optional(),
  polarDown: z.boolean().optional(),
});
export type Control = z.input<typeof controlSchema>;

/** One request to the model provider, as the server made it. */
const modelCallSchema = z.object({
  kind: z.enum(["chat", "title", "suggestion", "compaction"]),
  provider: z.enum(["anthropic", "openai"]),
  model: z.string(),
  script: z.string(),
  step: z.number(),
  tools: z.array(z.string()),
  /** Its messages, as JSON. */
  messages: z.string(),
});
export type ModelCall = z.infer<typeof modelCallSchema>;

export const stateSchema = z.object({
  requests: z.array(z.string()),
  modelCalls: z.array(modelCallSchema),
  charges: z.array(z.object({ credits: z.number() })),
});
export type LabState = z.infer<typeof stateSchema>;
