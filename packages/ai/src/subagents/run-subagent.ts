import {
  type ChatTransport,
  type FinishReason,
  getToolName,
  isTextUIPart,
  isToolUIPart,
  readUIMessageStream,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { type ChatError, parseChatError } from "../chat-error";
import { messageMetadataSchema } from "../message-metadata";
import type { ToolCallWatch } from "../tools/definition";
import type { TaskOutcome, TaskOutput } from "../tools/specs";
import { SUBAGENT_LIMITS, type SubagentName } from "./registry";

type Ending = { outcome: TaskOutcome; reason?: string };

/**
 * Runs a subagent in its child session until it reports or has to end
 * (ADR-0002): sends its brief, runs the tools it calls one at a time, and
 * sends their results. Never throws: however it ends, the parent gets what
 * it had. How it ended comes from the server and from here, never from what
 * the model wrote.
 */
export async function runSubagent({
  agent,
  sessionId,
  prompt,
  transport,
  runTool,
  signal,
  onRequest,
  onProgress = () => {},
}: {
  agent: SubagentName;
  /** The child session. */
  sessionId: string;
  prompt: string;
  transport: ChatTransport<UIMessage>;
  runTool: (
    name: string,
    input: unknown,
    watch: ToolCallWatch,
  ) => Promise<unknown>;
  signal?: AbortSignal | undefined;
  /** Called before each request, which sends the model the results so far. */
  onRequest?: () => void;
  /** Its conversation so far, each time there is more of it. */
  onProgress?: (messages: readonly UIMessage[]) => void;
}): Promise<TaskOutput> {
  const brief: UIMessage = {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text: prompt }],
  };
  let reply: UIMessage | null = null;

  function show(next: UIMessage): UIMessage {
    reply = next;
    onProgress([brief, next]);
    return next;
  }

  async function work(): Promise<Ending> {
    onProgress([brief]);
    for (;;) {
      onRequest?.();
      const answered = await request({
        transport,
        sessionId,
        brief,
        reply,
        signal,
        show,
      });
      if (!("reply" in answered)) {
        return answered;
      }
      const ending = endOf(answered);
      if (ending !== null) {
        return ending;
      }
      let current = answered.reply;
      for (const { toolCallId } of openCalls(current)) {
        current = show(await answerCall(current, toolCallId, runTool, signal));
        if (signal?.aborted === true) {
          return { outcome: "stopped" };
        }
      }
    }
  }

  const ending = await work();
  return { agent, sessionId, ...ending, ...textOf(reply, ending.outcome) };
}

type Answered = { reply: UIMessage; finishReason: FinishReason | undefined };

/** One chat request: the reply it goes on with, or how it ended the work. */
async function request({
  transport,
  sessionId,
  brief,
  reply,
  signal,
  show,
}: {
  transport: ChatTransport<UIMessage>;
  sessionId: string;
  brief: UIMessage;
  reply: UIMessage | null;
  signal: AbortSignal | undefined;
  show: (reply: UIMessage) => UIMessage;
}): Promise<Answered | Ending> {
  let latest = reply;
  let finish: { finishReason?: FinishReason | undefined } | null = null;
  // `readUIMessageStream` doesn't tell why a reply ended, or that it did.
  const watchFinish = new TransformStream<UIMessageChunk, UIMessageChunk>({
    transform(chunk, controller) {
      if (chunk.type === "finish") {
        finish = { finishReason: chunk.finishReason };
      }
      controller.enqueue(chunk);
    },
  });
  // Read through a function: TypeScript takes the variable for null, since it
  // is only set in the callback above.
  const finished = () => finish;
  try {
    const stream = await transport.sendMessages({
      trigger: "submit-message",
      chatId: sessionId,
      messageId: undefined,
      messages: reply === null ? [brief] : [brief, reply],
      abortSignal: signal,
    });
    for await (const message of readUIMessageStream({
      stream: stream.pipeThrough(watchFinish),
      terminateOnError: true,
      ...(reply === null ? {} : { message: reply }),
    })) {
      latest = show(message);
    }
  } catch (error) {
    return signal?.aborted === true
      ? { outcome: "stopped" }
      : endOfError(error instanceof Error ? error.message : String(error));
  }
  if (signal?.aborted === true) {
    return { outcome: "stopped" };
  }
  const end = finished();
  return end === null || latest === null
    ? { outcome: "failed", reason: "The connection to the server was lost." }
    : { reply: latest, finishReason: end.finishReason };
}

/** How the work ends with this reply; null while it waits for tools. */
function endOf({ reply, finishReason }: Answered): Ending | null {
  const metadata = messageMetadataSchema.safeParse(reply.metadata);
  switch (metadata.data?.cutOffBy) {
    case "balance":
      return { outcome: "out_of_credits" };
    case "budget":
      return { outcome: "over_budget" };
    case "model_limit":
      return {
        outcome: "failed",
        reason: "It wrote more than one reply can hold.",
      };
  }
  if (finishReason === "content-filter") {
    return { outcome: "failed", reason: "The model declined to answer." };
  }
  if (metadata.data?.isLastRequest === true) {
    return { outcome: "request_limit" };
  }
  return lastStep(reply).some(isToolUIPart) ? null : { outcome: "completed" };
}

function endOfError(message: string): Ending {
  const kind = parseChatError(message)?.kind ?? "unknown";
  switch (kind) {
    case "insufficient_credits":
      return { outcome: "out_of_credits" };
    case "budget_exceeded":
      return { outcome: "over_budget" };
    default:
      return { outcome: "failed", reason: FAILURES[kind] };
  }
}

/** In our own words: a provider's could hold anything. */
const FAILURES: Record<
  Exclude<ChatError["kind"], "insufficient_credits" | "budget_exceeded">,
  string
> = {
  rate_limited: "The model provider is limiting requests.",
  overloaded: "The model provider is busy or failing.",
  timeout: "The model provider stopped responding.",
  context_overflow: "Its work no longer fits the model's context window.",
  auth: "The server's key for its model was rejected.",
  unknown: "The request to the server failed.",
};

const lastStep = ({ parts }: UIMessage) =>
  parts.slice(parts.findLastIndex(({ type }) => type === "step-start") + 1);

function openCalls({ parts }: UIMessage) {
  return parts
    .filter(isToolUIPart)
    .filter(({ state }) => state === "input-available");
}

/** The reply with the result of one of its calls. */
async function answerCall(
  reply: UIMessage,
  toolCallId: string,
  runTool: Parameters<typeof runSubagent>[0]["runTool"],
  signal: AbortSignal | undefined,
): Promise<UIMessage> {
  const parts: UIMessage["parts"] = [];
  for (const part of reply.parts) {
    if (
      !isToolUIPart(part) ||
      part.toolCallId !== toolCallId ||
      part.state !== "input-available"
    ) {
      parts.push(part);
      continue;
    }
    // With what the provider said about the call, as the AI SDK keeps it.
    const { approval: _, ...call } = part;
    try {
      const output = await runTool(getToolName(part), part.input, { signal });
      parts.push({ ...call, state: "output-available", output });
    } catch (error) {
      parts.push({
        ...call,
        state: "output-error",
        errorText: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { ...reply, parts };
}

/** What the parent gets to read: the report, or all it wrote so far. */
function textOf(
  reply: UIMessage | null,
  outcome: TaskOutcome,
): Pick<TaskOutput, "text" | "cut"> {
  const isReport = outcome === "completed" || outcome === "request_limit";
  const parts = reply === null ? [] : isReport ? lastStep(reply) : reply.parts;
  const text = parts
    .filter(isTextUIPart)
    .map((part) => part.text.trim())
    .filter((part) => part !== "")
    .join("\n\n");
  const { reportChars } = SUBAGENT_LIMITS;
  return {
    // A report starts with its conclusion; work under way ends with the news.
    text: isReport ? text.slice(0, reportChars) : text.slice(-reportChars),
    cut: text.length > reportChars,
  };
}
