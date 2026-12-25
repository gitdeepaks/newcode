import {
  type DynamicToolUIPart,
  getToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithToolCalls,
  type ToolUIPart,
  type UIMessage,
} from "ai";
import { messageMetadataSchema } from "newcode-ai";
import { z } from "zod";

type ToolPart = ToolUIPart | DynamicToolUIPart;

/** What ended a reply early, if a limit did. */
export function cutOffBy(message: Pick<UIMessage, "metadata">) {
  const metadata = messageMetadataSchema.safeParse(message.metadata);
  return metadata.success ? metadata.data.cutOffBy : undefined;
}

/**
 * Whether the CLI should send the conversation again by itself: the model is
 * waiting for tool results. Not after a cut-off, where the next reply would
 * run into the same limit.
 */
export function shouldContinueTurn({
  messages,
}: {
  messages: UIMessage[];
}): boolean {
  const last = messages.at(-1);
  return (
    last !== undefined &&
    cutOffBy(last) === undefined &&
    lastAssistantMessageIsCompleteWithToolCalls({ messages })
  );
}

const unfinishedInputSchema = z.union([
  z.object({ path: z.string() }).transform(({ path }) => path),
  // OpenAI's arrives as the raw JSON text, broken off somewhere.
  z.string().transform((json, context) => {
    const path = /"path"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(json)?.[1];
    if (path === undefined) {
      context.addIssue({ code: "custom", message: "no path yet" });
      return z.NEVER;
    }
    return path.replaceAll(/\\(["\\/])/g, "$1");
  }),
]);

/**
 * A tool call whose input never arrived in full, so it was not run. Null for
 * any other, including one that ran and failed.
 */
export function unfinishedToolCall(
  part: ToolPart,
): { name: string; path: string | null } | null {
  const isUnfinished =
    part.state === "input-streaming" ||
    (part.state === "output-error" && z.string().safeParse(part.input).success);
  if (!isUnfinished) {
    return null;
  }
  const path = unfinishedInputSchema.safeParse(part.input);
  return { name: getToolName(part), path: path.success ? path.data : null };
}

/** Why, and what to do about it. */
const CUT_OFFS: Record<
  NonNullable<ReturnType<typeof cutOffBy>>,
  readonly string[]
> = {
  balance: [
    "Reply cut off: your credits ran low.",
    "Top up with /upgrade, then ask it to continue.",
  ],
  model_limit: [
    "Reply cut off: it reached the model's longest reply.",
    "Ask it to continue in smaller steps.",
  ],
  // Only in a subagent's session, which can't be continued.
  budget: ["Reply cut off: the session's budget ran low."],
};

const FILE_CHANGING_TOOLS = new Set([
  "write_file",
  "edit_file",
  "multi_edit",
  "delete_file",
]);

/** What to tell the user under a reply a limit cut off; null for any other. */
export function describeCutOff(
  message: Pick<UIMessage, "metadata" | "parts">,
): string | null {
  const limit = cutOffBy(message);
  if (limit === undefined) {
    return null;
  }
  const notRun = message.parts
    .filter(isToolUIPart)
    .map(unfinishedToolCall)
    .filter((call) => call !== null)
    .map(({ name, path }) => {
      if (name === "apply_patch") {
        return "The patch was not applied: no file was changed.";
      }
      return FILE_CHANGING_TOOLS.has(name)
        ? `${path ?? "The file"} was not changed.`
        : `${name} was not run.`;
    });
  const [reason, ...nextSteps] = CUT_OFFS[limit];
  return [reason, ...notRun, ...nextSteps].join(" ");
}
