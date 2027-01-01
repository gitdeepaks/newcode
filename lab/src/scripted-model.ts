import { z } from "zod";
import type { ModelCall, Scripts, Step } from "./script";

type Provider = ModelCall["provider"];
type StreamEvent = { type: string } & Record<string, unknown>;

const partSchema = z.object({ text: z.string().optional() }).loose();
const itemSchema = z
  .object({
    role: z.string().optional(),
    type: z.string().optional(),
    content: z.union([z.string(), z.array(partSchema)]).optional(),
  })
  .loose();
type Item = z.infer<typeof itemSchema>;

const requestSchema = z
  .object({
    model: z.string(),
    stream: z.boolean().default(false),
    system: z.unknown().optional(),
    instructions: z.unknown().optional(),
    // Anthropic's name for the conversation, and OpenAI's.
    messages: z.array(itemSchema).optional(),
    input: z.array(itemSchema).optional(),
    tools: z.array(z.object({ name: z.string().default("") })).default([]),
  })
  .loose();
type Request = z.infer<typeof requestSchema>;

export function providerOf(url: string): Provider | null {
  const { host } = new URL(url);
  return host === "api.anthropic.com"
    ? "anthropic"
    : host === "api.openai.com"
      ? "openai"
      : null;
}

/** Reads a request of the server to the provider, and finds what to answer. */
export function planReply(
  provider: Provider,
  body: unknown,
  scripts: Scripts,
): { call: ModelCall; step: Step; request: Request } {
  const request = requestSchema.parse(body);
  const items = request.messages ?? request.input ?? [];
  const kind = kindOf(request, items);
  const { script, index, step } =
    kind === "chat"
      ? scriptedStep(items, scripts)
      : { script: kind, index: 0, step: sideStep(kind, scripts) };
  return {
    request,
    step,
    call: {
      kind,
      provider,
      model: request.model,
      script,
      step: index,
      tools: request.tools.map(({ name }) => name),
      messages: JSON.stringify(items),
    },
  };
}

function kindOf(request: Request, items: Item[]): ModelCall["kind"] {
  if (request.stream) {
    return "chat";
  }
  const rules = JSON.stringify([
    request.system,
    request.instructions,
    items[0],
  ]).toLowerCase();
  return rules.includes("name this coding session")
    ? "title"
    : rules.includes("summar")
      ? "compaction"
      : "suggestion";
}

const SIDE_STEPS = {
  title: { text: "Lab session", usage: { input: 100, output: 5 } },
  suggestion: { text: "Add a test for it", usage: { input: 100, output: 5 } },
  compaction: {
    // The form that newcode asks for.
    text: JSON.stringify({
      objective: "Lab summary of the earlier work",
      requirements: [],
      decisions: [],
      workState: [],
      nextMove: "Go on",
      relevantFiles: [],
    }),
    usage: { input: 5_000, output: 200 },
  },
} satisfies Record<string, Step>;

const sideStep = (kind: keyof typeof SIDE_STEPS, scripts: Scripts): Step =>
  scripts[kind]?.[0] ?? SIDE_STEPS[kind];

const textOf = ({ content }: Item): string =>
  typeof content === "string"
    ? content
    : (content ?? []).map(({ text = "" }) => text).join("\n");

/** The step that is next in the turn of the last message with a text. */
function scriptedStep(
  items: Item[],
  scripts: Scripts,
): { script: string; index: number; step: Step } {
  let at = -1;
  let script = "";
  items.forEach((item, index) => {
    const text = textOf(item);
    // The result of the checks goes on with the turn that they are for.
    if (item.role !== "user" || text.trim() === "" || /<checks/.test(text)) {
      return;
    }
    at = index;
    script = [...text.matchAll(/\[\[([\w-]+)\]\]/g)].at(-1)?.[1] ?? "";
  });
  let index = 0;
  let wasModel = false;
  for (const item of items.slice(at + 1)) {
    const isModel =
      item.role === "assistant" ||
      item.type === "function_call" ||
      item.type === "reasoning";
    index += isModel && !wasModel ? 1 : 0;
    wasModel = isModel;
  }
  if (script === "") {
    const said = at === -1 ? "" : textOf(items[at] ?? {});
    return { script, index, step: { text: `Echo: ${said.slice(-200)}` } };
  }
  const steps = scripts[script] ?? [];
  const step = steps[index] ??
    steps.find(({ loop }) => loop) ?? { text: `End of ${script}` };
  return { script, index, step };
}

const DEFAULT_USAGE = { input: 1_000, output: 100, cacheRead: 0 };
let count = 0;

export function reply(
  provider: Provider,
  step: Step,
  { model, stream }: { model: string; stream: boolean },
  signal: AbortSignal | null | undefined,
): Response {
  count += 1;
  const id = `lab_${count}`;
  if (step.status !== undefined) {
    return refusal(step.status);
  }
  const { whole, events } =
    provider === "anthropic"
      ? anthropicReply(id, step, model)
      : openaiReply(id, step, model);
  return stream ? streamed(events, step, signal) : Response.json(whole);
}

export const refusal = (status: number) =>
  Response.json(
    { type: "error", error: { type: "lab_error", message: `lab ${status}` } },
    { status, headers: { "retry-after": "1" } },
  );

const piecesOf = (text: string) => text.match(/[\s\S]{1,40}/g) ?? [""];
const isBroken = ({ cut, hang }: Step) => cut === true || hang === true;
const argumentsOf = (call: NonNullable<Step["calls"]>[number]) =>
  call.raw ?? JSON.stringify(call.input ?? {});

function anthropicReply(id: string, step: Step, model: string) {
  const { text, calls = [], usage = DEFAULT_USAGE } = step;
  const message = {
    id,
    type: "message",
    role: "assistant",
    model,
    stop_sequence: null,
  };
  const input = {
    input_tokens: usage.input,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: usage.cacheRead ?? 0,
  };
  const events: StreamEvent[] = [
    {
      type: "message_start",
      message: {
        ...message,
        content: [],
        stop_reason: null,
        usage: { ...input, output_tokens: 1 },
      },
    },
  ];
  function addBlock(content_block: object, deltas: object[]) {
    const index = events.filter(
      ({ type }) => type === "content_block_start",
    ).length;
    events.push({ type: "content_block_start", index, content_block });
    for (const delta of deltas) {
      events.push({ type: "content_block_delta", index, delta });
    }
    if (!isBroken(step)) {
      events.push({ type: "content_block_stop", index });
    }
  }
  if (text !== undefined) {
    addBlock(
      { type: "text", text: "" },
      piecesOf(text).map((piece) => ({ type: "text_delta", text: piece })),
    );
  }
  calls.forEach((call, index) => {
    addBlock(
      {
        type: "tool_use",
        id: `toolu_${id}_${index}`,
        name: call.tool,
        input: {},
      },
      [{ type: "input_json_delta", partial_json: argumentsOf(call) }],
    );
  });
  if (!isBroken(step)) {
    events.push(
      {
        type: "message_delta",
        delta: {
          stop_reason:
            step.stop ?? (calls.length > 0 ? "tool_use" : "end_turn"),
          stop_sequence: null,
        },
        usage: { output_tokens: usage.output },
      },
      { type: "message_stop" },
    );
  }
  return {
    events,
    whole: {
      ...message,
      content: [{ type: "text", text: text ?? "ok" }],
      stop_reason: "end_turn",
      usage: { ...input, output_tokens: usage.output },
    },
  };
}

function openaiReply(id: string, step: Step, model: string) {
  const { text, calls = [], usage = DEFAULT_USAGE } = step;
  const cached = usage.cacheRead ?? 0;
  const response = { id, object: "response", created_at: 0, model };
  const done = {
    ...response,
    status: "completed",
    usage: {
      input_tokens: usage.input + cached,
      input_tokens_details: { cached_tokens: cached },
      output_tokens: usage.output,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: usage.input + cached + usage.output,
    },
  };
  const events: StreamEvent[] = [
    {
      type: "response.created",
      response: { ...response, status: "in_progress", output: [] },
    },
  ];
  const output: object[] = [];

  if (text !== undefined || calls.length === 0) {
    const said = text ?? "ok";
    const at = { item_id: `msg_${id}`, output_index: 0, content_index: 0 };
    const item = { id: at.item_id, type: "message", role: "assistant" };
    const part = { type: "output_text", text: said, annotations: [] };
    const whole = { ...item, status: "completed", content: [part] };
    events.push(
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { ...item, status: "in_progress", content: [] },
      },
      {
        type: "response.content_part.added",
        ...at,
        part: { ...part, text: "" },
      },
      ...piecesOf(said).map((delta) => ({
        type: "response.output_text.delta",
        ...at,
        delta,
      })),
    );
    if (!isBroken(step)) {
      events.push(
        { type: "response.output_text.done", ...at, text: said },
        { type: "response.output_item.done", output_index: 0, item: whole },
      );
    }
    output.push(whole);
  }
  calls.forEach((call, index) => {
    const output_index = output.length;
    const item_id = `fc_${id}_${index}`;
    const item = {
      id: item_id,
      type: "function_call",
      call_id: `call_${id}_${index}`,
      name: call.tool,
    };
    const whole = {
      ...item,
      arguments: argumentsOf(call),
      status: "completed",
    };
    output.push(whole);
    if (isBroken(step)) {
      return;
    }
    events.push(
      {
        type: "response.output_item.added",
        output_index,
        item: { ...item, arguments: "", status: "in_progress" },
      },
      {
        type: "response.function_call_arguments.delta",
        item_id,
        output_index,
        delta: whole.arguments,
      },
      {
        type: "response.function_call_arguments.done",
        item_id,
        output_index,
        arguments: whole.arguments,
      },
      { type: "response.output_item.done", output_index, item: whole },
    );
  });
  if (!isBroken(step)) {
    events.push({ type: "response.completed", response: { ...done, output } });
  }
  return {
    events: events.map((event, sequence_number) => ({
      ...event,
      sequence_number,
    })),
    whole: { ...done, output },
  };
}

function streamed(
  events: StreamEvent[],
  { chunkMs = 0, cut, hang }: Step,
  signal: AbortSignal | null | undefined,
): Response {
  const encoder = new TextEncoder();
  let next = 0;
  let stop: (() => void) | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stop = () => controller.error(signal?.reason);
      signal?.addEventListener("abort", stop);
    },
    async pull(controller) {
      const event = events[next];
      next += 1;
      if (event !== undefined) {
        if (chunkMs > 0) {
          await Bun.sleep(chunkMs);
        }
        if (signal?.aborted !== true) {
          controller.enqueue(
            encoder.encode(
              `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
            ),
          );
        }
      } else if (hang) {
        await new Promise<void>((resolve) => {
          signal?.addEventListener("abort", () => resolve());
        });
      } else if (cut) {
        controller.error(new Error("lab: the connection broke"));
      } else {
        controller.close();
      }
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
}
