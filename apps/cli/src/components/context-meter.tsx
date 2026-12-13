import type { CodingModelId, MessageMetadata } from "newcode-ai";
import { contextMeterView } from "../lib/context-meter";
import { useTheme } from "../lib/theme";

/** How full the session's context is, and what the session has cost. */
export function ContextMeter({
  metadata,
  modelId,
}: {
  metadata: MessageMetadata;
  modelId: CodingModelId;
}) {
  const theme = useTheme();
  const view = contextMeterView(metadata, modelId);

  return (
    <text>
      <span fg={view.nearlyFull ? theme.warn : theme.text}>{view.context}</span>
      <span fg={theme.textMuted}>
        {" "}
        · {view.tokens}
        {view.cost === null ? "" : ` · ${view.cost}`}
      </span>
    </text>
  );
}
