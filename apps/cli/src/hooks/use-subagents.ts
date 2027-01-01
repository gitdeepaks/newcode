import { DefaultChatTransport, type UIMessage } from "ai";
import type {
  AgentDefinition,
  CodingModelId,
  CustomAgent,
  Mode,
  ProjectContext,
} from "newcode-ai";
import {
  type Checkpoints,
  createTaskRunner,
  type Permissions,
  type RunTask,
} from "newcode-ai/client";
import { useMemo, useRef } from "react";
import { fetchReply } from "../lib/agent-reply";
import { client, getAuthHeaders } from "../lib/client";
import { configService } from "../lib/config";
import { sandbox } from "../lib/sandbox";
import { startSubagent } from "../lib/sessions";
import { subagentRuns } from "../lib/subagent-runs";
import { diagnostics } from "../lib/tool-services";
import { workspaceRoot } from "../lib/workspace-root";

/** What a subagent needs to know of the session that starts it. */
type Parent = {
  mode: Mode;
  modelId: CodingModelId;
  /** From a file: its limits hold for its subagents too. */
  agent: AgentDefinition | null;
  /** Those from files that it can start, besides newcode's own. */
  subagents: CustomAgent[];
  /** The turn under way: the id of the user's message. */
  turnId: string;
  projectContext: Promise<ProjectContext>;
};

/** Runs `task` calls, each in a child session of `sessionId`. */
export function useSubagents({
  sessionId,
  getParent,
  checkpoints,
  permissions,
}: {
  sessionId: string;
  /** Read when it is needed: it is the Turn's that is under way. */
  getParent: () => Parent;
  checkpoints: Checkpoints;
  permissions: Permissions;
}): RunTask {
  const getParentRef = useRef(getParent);
  getParentRef.current = getParent;

  return useMemo(() => {
    const runTask = createTaskRunner({
      workspaceRoot,
      sandbox,
      checkpoints,
      permissions,
      diagnostics,
      getPassEnv: configService.getPassEnv,
      getParent: () => {
        const { mode, modelId, agent, subagents } = getParentRef.current();
        return { mode, modelId, agent, subagents };
      },
      startSession: (child, signal) =>
        startSubagent(
          sessionId,
          { ...child, turnId: getParentRef.current().turnId },
          signal,
        ),
      transportTo: (childId) =>
        new DefaultChatTransport<UIMessage>({
          api: client.chat[":sessionId"]
            .$url({ param: { sessionId: childId } })
            .toString(),
          // The server goes by what the child was created as; the request
          // has to have a mode and a model all the same.
          body: async () => {
            const { mode, modelId, projectContext } = getParentRef.current();
            return { mode, modelId, projectContext: await projectContext };
          },
          headers: getAuthHeaders,
          fetch: Object.assign(
            (...request: Parameters<typeof fetch>) =>
              fetchReply(() => fetch(...request)),
            { preconnect: fetch.preconnect },
          ),
        }),
      onProgress: (toolCallId, progress) => {
        if (toolCallId !== undefined) {
          subagentRuns.update(toolCallId, progress);
        }
      },
    });

    return async function runAndShow(task, call) {
      const { toolCallId } = call;
      if (toolCallId === undefined) {
        return runTask(task, call);
      }
      try {
        const output = await runTask(task, call);
        subagentRuns.end(toolCallId, output);
        return output;
      } catch (error) {
        subagentRuns.end(toolCallId, null);
        throw error;
      }
    };
  }, [sessionId, checkpoints, permissions]);
}
