import {
  type DynamicToolUIPart,
  getToolName,
  isToolUIPart,
  type ToolUIPart,
} from "ai";
import { taskOutput } from "newcode-ai";
import type { SubagentProgress } from "newcode-ai/client";
import { createContext, useContext, useSyncExternalStore } from "react";
import { subagentRuns } from "../../lib/subagent-runs";
import { useTheme } from "../../lib/theme";
import { formatToolSummary } from "../../lib/tool-summary";

/** Opens a subagent's session. Null where that can't be done. */
export const OpenSubagentContext = createContext<
  ((sessionId: string) => void) | null
>(null);

/** Under a `task` call: what the subagent does now, or how to see its work. */
export function SubagentCard({
  part,
}: {
  part: ToolUIPart | DynamicToolUIPart;
}) {
  const theme = useTheme();
  const openSubagent = useContext(OpenSubagentContext);
  const progress = useSyncExternalStore(subagentRuns.subscribe, () =>
    subagentRuns.of(part.toolCallId),
  );
  const hasResult = useSyncExternalStore(subagentRuns.subscribe, () =>
    subagentRuns.hasResult(part.toolCallId),
  );
  if (part.state === "input-available") {
    return (
      <text fg={theme.textMuted} wrapMode="none" paddingLeft={2}>
        {hasResult ? "its report is ready" : describeProgress(progress)}
      </text>
    );
  }
  const output = taskOutput.safeParse(part.output);
  if (!output.success || openSubagent === null) {
    return null;
  }
  const { sessionId } = output.data;
  return (
    <text
      fg={theme.textMuted}
      wrapMode="none"
      paddingLeft={2}
      onMouseUp={() => openSubagent(sessionId)}
    >
      click or /subagents to see its work
    </text>
  );
}

function describeProgress(progress: SubagentProgress | undefined): string {
  if (progress === undefined) {
    return "waiting to start";
  }
  const calls = progress.messages
    .flatMap(({ parts }) => parts)
    .filter(isToolUIPart);
  const last = calls.at(-1);
  if (last === undefined) {
    return "thinking";
  }
  const count = `${calls.length} tool ${calls.length === 1 ? "call" : "calls"}`;
  const isRunning =
    last.state === "input-available" || last.state === "input-streaming";
  return isRunning
    ? `${count} · ${formatToolSummary({
        name: getToolName(last),
        state: "input-available",
        input: last.input,
      })}`
    : `${count} · thinking`;
}
