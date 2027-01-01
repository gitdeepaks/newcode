import {
  type DynamicToolUIPart,
  getToolName,
  isReasoningUIPart,
  isTextUIPart,
  isToolUIPart,
  type ReasoningUIPart,
  type TextUIPart,
  type ToolUIPart,
  type UIMessage,
} from "ai";
import {
  bashOutput,
  type CodingModelId,
  checksSchema,
  getCodingModel,
  type Mode,
  undoNoteSchema,
} from "newcode-ai";
import { memo, useMemo, useSyncExternalStore } from "react";
import {
  type ChecksLine,
  describeChecks,
  describeResult,
} from "../../lib/checks-summary";
import { describeMissingEnv } from "../../lib/env-hint";
import { getMarkdownSyntaxStyle } from "../../lib/markdown-style";
import { getModeColor } from "../../lib/mode-style";
import { describeCutOff, unfinishedToolCall } from "../../lib/reply-cut-off";
import { runningTools } from "../../lib/running-tools";
import { useTheme } from "../../lib/theme";
import { formatToolSummary } from "../../lib/tool-summary";
import { SubagentCard } from "./subagent-card";
import { ToolDiffs } from "./tool-diff";

type AnyUIMessagePart = UIMessage["parts"][number];

type ChatMessageProps = {
  message: UIMessage;
  width: number;
  mode: Mode;
  /** The agent from a file, if it isn't simply the mode. */
  agent?: string | null;
  modelId?: CodingModelId | undefined;
  durationMs?: number | undefined;
  streaming?: boolean;
  /** Whether the agent is still at it, so a check's result isn't the last. */
  turnOpen?: boolean;
  /** A user's message whose Turn's file changes are undone. */
  undone?: boolean;
  /** A click on a user's message, for "revert to here". Always the same. */
  onSelect?: ((messageId: string) => void) | undefined;
  /** Whether file diffs show in full, rather than their first lines. */
  diffsExpanded?: boolean;
};

export function ChatErrorMessage({
  error,
  width,
}: {
  error: Error;
  width: number;
}) {
  const theme = useTheme();

  return (
    <box flexDirection="column" width={width}>
      <text>
        <span fg={theme.danger}>
          <strong>Error</strong>
        </span>
      </text>
      <box
        border={["left"]}
        borderColor={theme.danger}
        backgroundColor={theme.surface}
        paddingX={2}
        paddingY={0}
        flexDirection="column"
        width={width}
      >
        <text fg={theme.danger} selectable>
          {error.message || "Something went wrong."}
        </text>
      </box>
    </box>
  );
}

/**
 * Drawn again only when something about it changed: a chat of 200 turns got a
 * whole new drawing for every word of a reply, and the memory for that wasn't
 * given back in time.
 */
export const ChatMessage = memo(DrawnMessage);

function DrawnMessage({
  message,
  width,
  mode,
  agent = null,
  modelId,
  durationMs,
  streaming,
  turnOpen = false,
  undone = false,
  onSelect,
  diffsExpanded = false,
}: ChatMessageProps) {
  const theme = useTheme();
  if (message.role === "system") {
    return <CompactionMessage message={message} width={width} />;
  }

  const isUser = message.role === "user";
  const modeColor = getModeColor(theme, mode);
  // The last result stands under the reply, once there is nothing to follow.
  const finalChecks = turnOpen
    ? -1
    : message.parts.findLastIndex(({ type }) => type === "data-checks");
  const parts = message.parts.map((part, index) =>
    index === finalChecks ? null : (
      <MessagePart
        // biome-ignore lint/suspicious/noArrayIndexKey: parts have no stable id; index is safe because parts are append-only.
        key={index}
        part={part}
        role={message.role}
        streaming={streaming === true}
        diffsExpanded={diffsExpanded}
      />
    ),
  );

  if (!isUser) {
    const cutOff = describeCutOff(message);
    const checks = turnOpen ? null : describeChecks(message);
    return (
      <box flexDirection="column" width={width} paddingX={2} gap={2}>
        {parts}
        {cutOff === null ? null : (
          <box border={["left"]} borderColor={theme.warn} paddingLeft={1}>
            <text fg={theme.warn} wrapMode="word" selectable>
              {cutOff}
            </text>
          </box>
        )}
        {checks === null ? null : <ChecksLineText line={checks} />}
        <AssistantMessageMeta
          label={agent ?? formatMode(mode)}
          modelId={modelId}
          durationMs={durationMs}
          color={modeColor}
        />
      </box>
    );
  }

  return (
    <box flexDirection="column" width={width}>
      <box
        border={["left"]}
        borderColor={modeColor}
        backgroundColor={theme.elevatedSurface}
        paddingX={2}
        paddingY={1}
        flexDirection="column"
        {...(onSelect === undefined
          ? {}
          : { onMouseUp: () => onSelect(message.id) })}
      >
        {parts}
      </box>
      {undone ? (
        <text fg={theme.textMuted} paddingX={2}>
          ↩ The file changes from this turn are undone
        </text>
      ) : null}
    </box>
  );
}

/** Where the session was compacted, and the summary the model now sees. */
function CompactionMessage({
  message,
  width,
}: {
  message: UIMessage;
  width: number;
}) {
  const theme = useTheme();
  const summary = message.parts
    .filter(isTextUIPart)
    .map((part) => part.text)
    .join("\n");

  return (
    <box flexDirection="column" width={width} paddingX={2} gap={1}>
      <text fg={theme.textMuted}>
        ── Earlier messages are summarized for the model ──
      </text>
      <box border={["left"]} borderColor={theme.borderSubtle} paddingLeft={1}>
        <text fg={theme.textMuted} selectable>
          {summary}
        </text>
      </box>
    </box>
  );
}

function AssistantMessageMeta({
  label,
  modelId,
  durationMs,
  color,
}: {
  /** Who wrote it. */
  label: string;
  modelId?: CodingModelId | undefined;
  durationMs?: number | undefined;
  color: string;
}) {
  const theme = useTheme();
  const modelLabel = modelId ? getCodingModel(modelId).label : undefined;
  const durationLabel = formatDuration(durationMs);

  return (
    <text>
      <span fg={color}>▣</span>
      <span fg={theme.text}> </span>
      <span fg={theme.text}>
        <strong>{label}</strong>
      </span>
      {modelLabel ? <span fg={theme.textMuted}> · {modelLabel}</span> : null}
      {durationLabel ? (
        <span fg={theme.textMuted}> · {durationLabel}</span>
      ) : null}
    </text>
  );
}

function formatMode(mode: Mode) {
  return mode.charAt(0).toUpperCase() + mode.slice(1);
}

function formatDuration(durationMs?: number) {
  if (
    durationMs === undefined ||
    !Number.isFinite(durationMs) ||
    durationMs < 0
  ) {
    return undefined;
  }

  return `${(durationMs / 1000).toFixed(1)}s`;
}

type MessagePartProps = {
  part: AnyUIMessagePart;
  role: UIMessage["role"];
  streaming: boolean;
  diffsExpanded: boolean;
};

function MessagePart({
  part,
  role,
  streaming,
  diffsExpanded,
}: MessagePartProps) {
  if (isTextUIPart(part)) {
    return <TextPart part={part} role={role} streaming={streaming} />;
  }
  if (isReasoningUIPart(part)) {
    return <ReasoningPart part={part} />;
  }
  if (isToolUIPart(part)) {
    return (
      <ToolPart
        part={part}
        streaming={streaming}
        diffsExpanded={diffsExpanded}
      />
    );
  }
  if (part.type === "data-undo") {
    return <UndoPart data={part.data} />;
  }
  if (part.type === "data-checks") {
    return <ChecksPart data={part.data} />;
  }
  return null;
}

/** A result the model went on from. */
function ChecksPart({ data }: { data: unknown }) {
  const checks = checksSchema.safeParse(data);
  if (!checks.success) {
    return null;
  }
  const line = describeResult(checks.data);
  return (
    <ChecksLineText
      line={{
        ...line,
        text: checks.data.sentBack
          ? `${line.text} Sent back to fix.`
          : line.text,
      }}
    />
  );
}

function ChecksLineText({
  line: { tone, text, missingEnv },
}: {
  line: ChecksLine;
}) {
  const theme = useTheme();
  const color = {
    passed: theme.success,
    failed: theme.danger,
    unchecked: theme.warn,
  }[tone];
  return (
    <box flexDirection="column">
      <text fg={color} wrapMode="word" selectable>
        {text}
      </text>
      <MissingEnvHint names={missingEnv} />
    </box>
  );
}

/** Says that this message told the model about an `/undo`. */
function UndoPart({ data }: { data: unknown }) {
  const theme = useTheme();
  const note = undoNoteSchema.safeParse(data);
  if (!note.success) {
    return null;
  }
  const count = note.data.restored.total + note.data.deleted.total;
  const turns = note.data.turns?.total ?? 0;
  const from = turns > 1 ? ` from ${turns} turns` : "";
  return (
    <text fg={theme.textMuted}>
      {`↩ ${count} file ${count === 1 ? "change" : "changes"}${from} undone before this message`}
    </text>
  );
}

type TextPartProps = {
  part: TextUIPart;
  role: UIMessage["role"];
  streaming: boolean;
};

function TextPart({ part, role, streaming }: TextPartProps) {
  const theme = useTheme();
  const content = part.text || " ";
  const isStreaming = streaming && part.state === "streaming";
  // OpenTUI lays out all of the text again for a new object.
  const tableOptions = useMemo(
    () =>
      ({
        borderStyle: "rounded",
        borderColor: theme.border,
        wrapMode: "word",
      }) as const,
    [theme],
  );

  if (role === "user") {
    return (
      <text fg={theme.text} selectable>
        {content}
      </text>
    );
  }

  return (
    <markdown
      content={content}
      syntaxStyle={getMarkdownSyntaxStyle(theme)}
      fg={theme.text}
      streaming={isStreaming}
      tableOptions={tableOptions}
    />
  );
}

function ReasoningPart({ part }: { part: ReasoningUIPart }) {
  const theme = useTheme();

  return (
    <box border={["left"]} borderColor={theme.textMuted} paddingLeft={1}>
      <text fg={theme.textMuted} selectable>
        {part.text || " "}
      </text>
    </box>
  );
}

function ToolPart({
  part,
  streaming,
  diffsExpanded,
}: {
  part: ToolUIPart | DynamicToolUIPart;
  streaming: boolean;
  diffsExpanded: boolean;
}) {
  const theme = useTheme();
  const name = getToolName(part);
  const unfinished = streaming ? null : unfinishedToolCall(part);
  if (unfinished !== null) {
    const target = unfinished.path === null ? "" : ` ${unfinished.path}`;
    return (
      <ToolLine
        color={theme.danger}
        summary={`[tool: ${name}]${target} not run: the call was incomplete`}
      />
    );
  }

  switch (part.state) {
    case "input-available":
      return (
        <box flexDirection="column">
          <ToolLine
            color={theme.textMuted}
            summary={formatToolSummary({
              name,
              state: part.state,
              input: part.input,
            })}
          />
          <LiveOutput toolCallId={part.toolCallId} />
          {name === "task" ? <SubagentCard part={part} /> : null}
        </box>
      );
    case "output-available":
      return (
        <box flexDirection="column">
          <ToolLine
            color={theme.textMuted}
            summary={formatToolSummary({
              name,
              state: part.state,
              input: part.input,
              output: part.output,
            })}
          />
          {name === "bash" ? (
            <MissingEnvHint
              names={bashOutput.safeParse(part.output).data?.missingEnv}
            />
          ) : null}
          <ToolDiffs part={part} expanded={diffsExpanded} />
          {name === "task" ? <SubagentCard part={part} /> : null}
        </box>
      );
    case "output-error":
      return (
        <ToolLine
          color={theme.danger}
          summary={formatToolSummary({
            name,
            state: part.state,
            input: part.input,
            errorText: part.errorText,
          })}
        />
      );
    default:
      return (
        <ToolLine
          color={theme.textMuted}
          summary={formatToolSummary({
            name,
            state: "input-available",
            input: part.input,
          })}
        />
      );
  }
}

/** The last lines a command has printed, while it runs. */
function LiveOutput({ toolCallId }: { toolCallId: string }) {
  const theme = useTheme();
  const tail = useSyncExternalStore(runningTools.subscribe, () =>
    runningTools.tailOf(toolCallId),
  );
  return tail === "" ? null : (
    <box border={["left"]} borderColor={theme.borderSubtle} paddingLeft={1}>
      <text fg={theme.textMuted} wrapMode="none" selectable>
        {tail}
      </text>
    </box>
  );
}

/** What a failed command seems to miss, and how to share it. */
function MissingEnvHint({ names }: { names: readonly string[] | undefined }) {
  const theme = useTheme();
  return names === undefined ? null : (
    <text fg={theme.warn} wrapMode="word" selectable>
      {describeMissingEnv(names)}
    </text>
  );
}

function ToolLine({ color, summary }: { color: string; summary: string }) {
  const theme = useTheme();

  return (
    <box border={["left"]} borderColor={theme.textMuted} paddingLeft={1}>
      <text fg={color} selectable>
        {summary}
      </text>
    </box>
  );
}
