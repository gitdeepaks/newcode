import { type CodingModelId, codingModelIdSchema, type Mode } from "newcode-ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";

export type MessageLabels = {
  mode: Mode;
  /** The agent from a file, or null for the mode itself. */
  agent: string | null;
  /** Undefined for a model no longer in the registry, or not known. */
  modelId: CodingModelId | undefined;
  durationMs: number | undefined;
};

/**
 * What a message is labelled with, from the metadata the server stamps on
 * replies. A user's message takes its reply's mode. The reply still being
 * written has the current mode and model until its first model call ends,
 * and no duration until the turn does; any other without labels has the
 * current mode and no model.
 */
export function messageLabels(
  messages: readonly CodingAgentUIMessage[],
  index: number,
  current: {
    mode: Mode;
    agent: string | null;
    modelId: CodingModelId;
    turnOpen: boolean;
  },
): MessageLabels {
  const message = messages[index];
  const reply =
    message?.role === "user"
      ? messages.slice(index + 1).find(({ role }) => role !== "user")
      : message;
  const metadata = reply?.role === "assistant" ? reply.metadata : undefined;
  // The reply still being written.
  const pending =
    current.turnOpen &&
    message?.role === "assistant" &&
    index === messages.length - 1;
  const model = codingModelIdSchema.safeParse(metadata?.modelId);
  return {
    mode: metadata?.mode ?? current.mode,
    agent: metadata === undefined ? current.agent : (metadata.agent ?? null),
    modelId: model.success
      ? model.data
      : metadata?.modelId === undefined && pending
        ? current.modelId
        : undefined,
    // Shown once the turn is over: until then it is the latest call's.
    durationMs: pending ? undefined : metadata?.durationMs,
  };
}
