import { join } from "node:path";
import { getToolName, isToolUIPart } from "ai";
import { codingModelIdSchema, getCodingModel } from "newcode-ai";
import { writeFresh } from "newcode-ai/client";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { describeChecks } from "./checks-summary";
import { formatToolSummary } from "./tool-summary";

export type ExportFormat = "markdown" | "json";

/**
 * A session as a document to read: each message's text, a line for each
 * tool call and the checks, but not the model's reasoning or what the tools
 * returned. `/export json` keeps all of it instead.
 */
export function sessionMarkdown(
  messages: readonly CodingAgentUIMessage[],
  {
    sessionId,
    title,
    exportedAt,
  }: { sessionId: string; title: string | null; exportedAt: Date },
): string {
  const firstPrompt = messages
    .find(({ role }) => role === "user")
    ?.parts.find((part) => part.type === "text")?.text;
  const heading =
    firstLine(title) || firstLine(firstPrompt) || "newcode session";
  const sections = [
    `# ${heading}`,
    `Exported from newcode on ${exportedAt.toISOString().slice(0, 10)}. Session \`${sessionId}\`.`,
    ...messages.map(messageMarkdown),
  ];
  return `${sections.join("\n\n")}\n`;
}

function firstLine(text: string | null | undefined): string {
  return text?.trim().split("\n")[0]?.trim() ?? "";
}

function messageMarkdown(message: CodingAgentUIMessage): string {
  const body = message.parts.flatMap((part): string[] => {
    if (part.type === "text") {
      return part.text.trim() === "" ? [] : [part.text.trim()];
    }
    if (isToolUIPart(part)) {
      const summary = formatToolSummary({
        name: getToolName(part),
        state:
          part.state === "output-available" || part.state === "output-error"
            ? part.state
            : "input-available",
        input: part.input,
        ...(part.state === "output-available" ? { output: part.output } : {}),
        ...(part.state === "output-error" ? { errorText: part.errorText } : {}),
      });
      return [`- \`${summary.replaceAll("`", "'")}\``];
    }
    return [];
  });
  const checks = message.role === "assistant" ? describeChecks(message) : null;
  return [
    `## ${headingOf(message)}`,
    ...body,
    ...(checks === null ? [] : [`_${checks.text}_`]),
  ].join("\n\n");
}

function headingOf(message: CodingAgentUIMessage): string {
  switch (message.role) {
    case "user":
      return "You";
    case "system":
      return "Summary of the earlier messages";
    case "assistant": {
      const { mode, agent, modelId } = message.metadata ?? {};
      const model = codingModelIdSchema.safeParse(modelId);
      return [
        "newcode",
        ...(mode === undefined
          ? []
          : [agent ?? `${mode.charAt(0).toUpperCase()}${mode.slice(1)}`]),
        ...(model.success ? [getCodingModel(model.data).label] : []),
      ].join(" · ");
    }
  }
}

/** The session with every part, as the server stores it. */
export function sessionJson(
  messages: readonly CodingAgentUIMessage[],
  { sessionId, exportedAt }: { sessionId: string; exportedAt: Date },
): string {
  return `${JSON.stringify(
    { sessionId, exportedAt: exportedAt.toISOString(), messages },
    null,
    2,
  )}\n`;
}

/**
 * Writes the session to the folder newcode runs in, as
 * `newcode-session-<id>.md` or `.json`; another export of the same session
 * replaces it. Returns the path.
 */
export async function exportSession(
  messages: readonly CodingAgentUIMessage[],
  {
    sessionId,
    title,
    format,
    folder,
  }: {
    sessionId: string;
    /** The Markdown's heading; without one, it is the first prompt. */
    title: string | null;
    format: ExportFormat;
    folder: string;
  },
): Promise<string> {
  const options = { sessionId, title, exportedAt: new Date() };
  const path = join(
    folder,
    `newcode-session-${sessionId.slice(0, 12)}.${format === "json" ? "json" : "md"}`,
  );
  // A command could have put a link there: the name is known beforehand.
  await writeFresh(
    path,
    format === "json"
      ? sessionJson(messages, options)
      : sessionMarkdown(messages, options),
  );
  return path;
}
