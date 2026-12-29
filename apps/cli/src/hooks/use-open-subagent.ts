import { getToolName, isToolUIPart } from "ai";
import { storedTaskInput, taskOutput } from "newcode-ai";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import { createElement } from "react";
import { useNavigate } from "react-router";
import { useDialog } from "../components/dialog";
import { SearchListDialog } from "../components/search-list-dialog";
import { toast } from "../components/toast";
import { type AgentChoice, toRoute } from "../lib/agent-choice";
import { client } from "../lib/client";
import { oneLine } from "../lib/one-line";
import { subagentLabel } from "../lib/tool-summary";
import type { ChatLocationState } from "../routes/state";

/** Opens a subagent's session, to read: from its card or from a list. */
export function useOpenSubagent({
  sessionId,
  messages,
  choice,
  isBusy,
}: {
  sessionId: string;
  messages: readonly CodingAgentUIMessage[];
  /** Selected again when the user comes back. */
  choice: AgentChoice;
  /** Leaving the session would end the turn under way. */
  isBusy: boolean;
}) {
  const navigate = useNavigate();
  const { openDialog, closeDialog } = useDialog();

  async function openSubagent(childId: string) {
    if (isBusy) {
      toast.info("The agent is still working", {
        description: "Open a subagent once the turn is over.",
      });
      return;
    }
    // Asked first: a session that is gone would lead to the home screen.
    if (!(await isThere(childId))) {
      toast.warning("Could not open this subagent", {
        description:
          "Its session was deleted, or the server can't be reached. Its report is still in this conversation.",
      });
      return;
    }
    const state: ChatLocationState = {
      prompt: "",
      ...toRoute(choice),
      openedFrom: sessionId,
    };
    navigate(`/sessions/${childId}`, { state });
  }

  function pickSubagent() {
    const options = subagentsOf(messages);
    if (options.length === 0) {
      toast.info("No subagents to open", {
        description: "None has finished in this session.",
      });
      return;
    }
    openDialog({
      title: "Subagents",
      content: createElement(SearchListDialog, {
        title: "Subagents",
        options,
        placeholder: "Search subagents",
        onOptionSelect: ({ id }: { id: string }) => {
          closeDialog();
          void openSubagent(id);
        },
      }),
    });
  }

  return { openSubagent, pickSubagent };
}

/** The latest first. One that never got its result has no session to open. */
function subagentsOf(messages: readonly CodingAgentUIMessage[]) {
  return messages
    .flatMap(({ parts }) => parts)
    .filter(isToolUIPart)
    .filter((part) => getToolName(part) === "task")
    .flatMap((part) => {
      const input = storedTaskInput.safeParse(part.input);
      const output = taskOutput.safeParse(part.output);
      return input.success && output.success
        ? [
            {
              id: output.data.sessionId,
              label: oneLine(input.data.description),
              metadata: subagentLabel(input.data.agent),
            },
          ]
        : [];
    })
    .reverse();
}

async function isThere(id: string): Promise<boolean> {
  try {
    const res = await client.sessions[":id"].messages.$get({ param: { id } });
    return res.ok;
  } catch {
    return false;
  }
}
