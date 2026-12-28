import type { CodingAgentUIMessage } from "newcode-ai/server";
import { createElement } from "react";
import { useNavigate } from "react-router";
import { useDialog } from "../components/dialog";
import { SearchListDialog } from "../components/search-list-dialog";
import { TextInputDialog } from "../components/text-input-dialog";
import { toast } from "../components/toast";
import { type AgentChoice, toRoute } from "../lib/agent-choice";
import type { PromptCommandInvocation } from "../lib/prompt-commands";
import { exportSession } from "../lib/session-export";
import { fetchSessionTitle, forkSession, renameSession } from "../lib/sessions";
import { workspaceRoot } from "../lib/workspace-root";
import type { ChatLocationState } from "../routes/state";

/** `/rename`, `/fork` and `/export`: what is done to the open session. */
export function useSessionCommands({
  sessionId,
  messages,
  choice,
}: {
  sessionId: string;
  messages: readonly CodingAgentUIMessage[];
  /** Selected in the copy too. */
  choice: AgentChoice;
}) {
  const navigate = useNavigate();
  const { openDialog, closeDialog } = useDialog();

  function rename(args: readonly string[]) {
    const title = args.join(" ").trim();
    if (title !== "") {
      void renameSession(sessionId, title);
      return;
    }
    openDialog({
      title: "Rename session",
      content: createElement(TextInputDialog, {
        title: "Rename session",
        placeholder: "A name for this session",
        hint: "enter rename · esc keep the name",
        onSubmit: (value: string) => {
          closeDialog();
          void renameSession(sessionId, value);
        },
      }),
    });
  }

  /** Picks the message whose reply the copy ends with: the latest is all. */
  function pickFork() {
    const options = messages
      .filter(({ role }) => role === "user")
      .map((message, index) => ({
        id: message.id,
        label: firstLine(message) || "(no text)",
        metadata: `message ${index + 1}`,
      }))
      .reverse();
    if (options.length === 0) {
      toast.info("Nothing to fork", {
        description: "Send a message first: a fork copies the history.",
      });
      return;
    }
    openDialog({
      title: "Fork from a message",
      content: createElement(SearchListDialog, {
        title: "Fork from a message",
        options,
        placeholder: "Search your messages",
        footer: createElement(
          "text",
          null,
          "The new session has the history up to the reply to it.",
        ),
        onOptionSelect: ({ id }: { id: string }) => {
          closeDialog();
          void fork(id);
        },
      }),
    });
  }

  async function fork(upToMessageId: string) {
    const id = await forkSession(sessionId, upToMessageId);
    if (id === null) {
      return;
    }
    toast.success("Forked into a new session", {
      description: "The original is unchanged, under /sessions.",
    });
    const state: ChatLocationState = { prompt: "", ...toRoute(choice) };
    navigate(`/sessions/${id}`, { state });
  }

  async function exportTo(args: readonly string[]) {
    const [format = "md"] = args;
    if (format !== "md" && format !== "json") {
      toast.warning("Unknown format", {
        description: "Use /export for Markdown, or /export json.",
      });
      return;
    }
    try {
      const path = await exportSession(messages, {
        sessionId,
        title: format === "md" ? await fetchSessionTitle(sessionId) : null,
        format: format === "json" ? "json" : "markdown",
        folder: workspaceRoot,
      });
      toast.success("Session exported", { description: path, duration: 9000 });
    } catch (error) {
      toast.error("Could not export the session", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Runs the command if it is one of these. */
  return function runSessionCommand(command: PromptCommandInvocation) {
    switch (command.name) {
      case "/rename":
        rename(command.args);
        return true;
      case "/fork":
        pickFork();
        return true;
      case "/export":
        void exportTo(command.args);
        return true;
      default:
        return false;
    }
  };
}

/** How the user's message starts, to name it. */
function firstLine(message: CodingAgentUIMessage): string {
  const text = message.parts.find((part) => part.type === "text");
  return text === undefined ? "" : (text.text.trim().split("\n")[0] ?? "");
}
