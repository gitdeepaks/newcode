import type { TextareaRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import { getCodingModel, getModeConfig, PROVIDER_LABELS } from "newcode-ai";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { z } from "zod";
import type { SelectedAgent } from "../hooks/use-agents";
import { useFileMentionMenu } from "../hooks/use-file-mention-menu";
import { useLatestState } from "../hooks/use-latest-state";
import { usePromptCommandMenu } from "../hooks/use-prompt-command-menu";
import { useTrustQuestion } from "../hooks/use-trust-question";
import { cliOptions } from "../lib/cli-options";
import {
  type CommandRun,
  type NotSent,
  trustCommandFile,
} from "../lib/command-files";
import { bindingOf, isKey, promptKeys } from "../lib/keys";
import { getModeColor } from "../lib/mode-style";
import type {
  PromptCommandChoice,
  PromptCommandInvocation,
} from "../lib/prompt-commands";
import { sandbox } from "../lib/sandbox";
import { useTheme } from "../lib/theme";
import { type TuiLayerKeyHandler, useTuiLayer } from "../lib/tui-layer-manager";
import { hasBash, type TurnAgent } from "../lib/turn-agent";
import { typing } from "../lib/typing";
import { describeProblem } from "../lib/watched-files";
import { FileMentionPopover } from "./file-mention-popover";
import { PromptCommandPopover } from "./prompt-command-popover";
import { toast } from "./toast";

/** So that a test can tell whether Enter would send now. */
export const BUSY_PROMPT_ID = "busy-prompt";

const promptSchema = z.string().refine((prompt) => prompt.trim().length > 0);

type PromptTextAreaProps = {
  /** `typed` is what the user typed for it, if that was a command. */
  onSubmitPrompt: (prompt: string, agent: TurnAgent, typed?: string) => void;
  /**
   * Who the message is for, before it is sent: the agent a command names, or
   * the selected one, with the subagents that `text` names. Null: nothing may
   * be sent, and the user knows why.
   */
  takeAgent: (options: {
    text: string;
    named?: string | null;
  }) => TurnAgent | Promise<TurnAgent | null>;
  /**
   * Runs a command that runs others first, and sends it. What comes back is
   * why it wasn't sent.
   */
  onRunCommand: (run: CommandRun) => Promise<NotSent | null>;
  /** One that was started before this prompt was there. Asked for once. */
  takeCommand?: () => CommandRun | null;
  /** A message that this screen was opened with and didn't send. Once. */
  takeUnsent?: () => string | null;
  /** Enter with nothing typed. Does nothing unless this is given. */
  onSubmitEmpty?: () => void;
  /** Esc: stops what is under way. False if nothing was. */
  onStop?: () => boolean;
  /**
   * Esc with nothing typed. Text would be lost, so with some it isn't called,
   * and the user is told how to leave.
   */
  onLeave?: () => void;
  onPromptChange?: (prompt: string) => void;
  onAcceptPlaceholder?: ((prompt: string) => void) | undefined;
  onCommand?: ((command: PromptCommandInvocation) => void) | undefined;
  clearOnSubmit?: boolean;
  /**
   * Something is under way, such as a reply. The prompt takes text, and what
   * Enter sends waits until it is over.
   */
  busy?: boolean;
  /** What was under way failed, so nothing goes on from it by itself. */
  hasFailed?: boolean;
  /** Takes text, but Enter does nothing yet: the chat isn't there. Says this. */
  opening?: string | null;
  /** What was typed before this prompt was there. Asked for once. */
  takeTypedAhead?: () => string;
  width?: number;
  placeholder?: string;
  agent: SelectedAgent;
  /** Shown at the right of the mode and model line. */
  status?: ReactNode;
};

export function PromptTextArea({
  onSubmitPrompt,
  takeAgent,
  onRunCommand,
  takeCommand,
  takeUnsent,
  onSubmitEmpty,
  onStop,
  onLeave,
  onPromptChange,
  onAcceptPlaceholder,
  onCommand,
  clearOnSubmit = false,
  busy = false,
  hasFailed = false,
  opening = null,
  takeTypedAhead,
  width = 82,
  placeholder = "Ask anything…",
  agent,
  status,
}: PromptTextAreaProps) {
  const theme = useTheme();
  const { height: terminalHeight } = useTerminalDimensions();
  const textareaRef = useRef<TextareaRenderable>(null);
  const commandMenu = usePromptCommandMenu();
  const fileMentionMenu = useFileMentionMenu();
  const askForTrust = useTrustQuestion();
  // For what goes on after a question, during which these can change.
  const latestRef = useRef({ takeAgent, onSubmitPrompt, onRunCommand });
  latestRef.current = { takeAgent, onSubmitPrompt, onRunCommand };

  const clearPrompt = useCallback(() => {
    commandMenu.clearPrompt();
    fileMentionMenu.clearPrompt();
    textareaRef.current?.clear();
  }, [commandMenu, fileMentionMenu]);

  // The menu hooks return fresh objects every render, so this handler is
  // rebuilt every render too; memoising it would buy nothing.
  const handleKey: TuiLayerKeyHandler = (key) => {
    const text = readPrompt();
    if (isKey(key, promptKeys.leave)) {
      return handleMenuKey(key) || stop() || leaveOrSayHow();
    }

    // A key for a dialog's own text field comes by here too. An Enter that
    // sends the text ends this.
    if (isFocused) {
      typing.note();
    }

    if (
      isKey(key, promptKeys.takeSuggestion) &&
      text.trim().length === 0 &&
      placeholder.trim().length > 0 &&
      onAcceptPlaceholder
    ) {
      replacePrompt(placeholder);
      onAcceptPlaceholder(placeholder);
      return true;
    }

    if (
      (key.name === "return" || key.name === "enter") &&
      insertMention(fileMentionMenu.insertActiveOption())
    ) {
      // Or the text field takes it too, and sends the message.
      key.preventDefault();
      return true;
    }

    if (handleMenuKey(key)) {
      return true;
    }

    if (isKey(key, promptKeys.clear)) {
      if (text.trim().length === 0) {
        return false;
      }

      clearPrompt();
      return true;
    }

    return false;
  };

  /**
   * What the text field holds, for the menus too. Their own copy comes with
   * the field's change event, which can be behind the keys.
   */
  function readPrompt(): string {
    const text = textareaRef.current?.plainText ?? "";
    commandMenu.updatePrompt(text);
    fileMentionMenu.updatePrompt(text);
    return text;
  }

  function handleMenuKey(key: { name: string }): boolean {
    return fileMentionMenu.handleKey(key) || commandMenu.handleKey(key);
  }

  /** What waits to be sent stays: whoever stops the reply has a new idea. */
  function stop(): boolean {
    const didStop = onStop?.() ?? false;
    if (didStop) {
      setIsWaiting(false);
    }
    return didStop;
  }

  function leaveOrSayHow(): boolean {
    if (onLeave === undefined) {
      return false;
    }
    const text = textareaRef.current?.plainText;
    if (text === undefined || text.trim() === "") {
      onLeave();
    } else {
      toast.info("Your text is still in the prompt", {
        id: "text-kept",
        description: "To leave, clear it with Ctrl+C and press Esc again.",
      });
    }
    return true;
  }

  const { isFocused } = useTuiLayer({ onKey: handleKey, takesFocus: true });

  function handleSubmit() {
    if (opening !== null) {
      return;
    }

    const parsedPrompt = promptSchema.safeParse(readPrompt());
    // A message sent a moment ago makes it busy with the next render.
    if (busy || hasSentRef.current) {
      setIsWaiting(parsedPrompt.success && onStop !== undefined);
      return;
    }
    typing.end();

    if (!parsedPrompt.success) {
      if (onSubmitEmpty !== undefined) {
        setHasSent(true);
        onSubmitEmpty();
      }
      return;
    }

    const choice = commandMenu.choose(parsedPrompt.data);
    if (choice !== null) {
      runCommand(choice);
      return;
    }
    if (parsedPrompt.data.trimStart().startsWith("/")) {
      void submitUnlessCommand(parsedPrompt.data);
      return;
    }
    submitText(parsedPrompt.data);
  }

  // Whether the user pressed Enter for a text that can't be sent yet.
  const [isWaiting, setIsWaiting, isWaitingRef] = useLatestState(false);

  // A second message can come before the render that makes it busy. It waits,
  // instead of going out beside the first.
  const [hasSent, setHasSent, hasSentRef] = useLatestState(false);
  useLayoutEffect(() => {
    if (hasSent) {
      setHasSent(false);
    }
  }, [hasSent, setHasSent]);

  function submitText(text: string) {
    if (isPreparingRef.current) {
      return;
    }
    const agent = takeAgent({ text });
    if (agent instanceof Promise) {
      void submitOnceTaken(text, agent);
    } else {
      sendText(text, agent);
    }
  }

  /** Without a yes to the agent's file, what was typed stays. */
  async function submitOnceTaken(
    text: string,
    taken: Promise<TurnAgent | null>,
  ) {
    isPreparingRef.current = true;
    const agent = await taken;
    isPreparingRef.current = false;
    // The user has left this screen, or typed on.
    if (agent !== null && textareaRef.current?.plainText === text) {
      sendText(text, agent);
    }
  }

  function sendText(text: string, agent: TurnAgent) {
    if (clearOnSubmit) {
      clearPrompt();
    }
    setHasSent(true);
    latestRef.current.onSubmitPrompt(text, agent);
  }

  async function submitUnlessCommand(text: string) {
    if (isPreparingRef.current) {
      return;
    }
    isPreparingRef.current = true;
    const choice = await commandMenu.chooseAgain(text);
    isPreparingRef.current = false;
    // The user has left this screen, or typed on.
    if (textareaRef.current?.plainText !== text) {
      return;
    }
    if (choice === null) {
      submitText(text);
    } else {
      runCommand(choice);
    }
  }

  function handleCommandSelect(index: number) {
    if (busy || opening !== null) {
      return;
    }

    const choice = commandMenu.chooseAtIndex(index);
    if (choice !== null) {
      runCommand(choice);
    }
  }

  // A second Enter can come while the files are read, or the user is asked.
  const isPreparingRef = useRef(false);

  function runCommand(choice: PromptCommandChoice) {
    switch (choice.kind) {
      case "built_in":
        onCommand?.(choice.command);
        clearPrompt();
        return;
      case "file":
        void sendCommandFile(choice.name, choice.args);
        return;
      case "problem":
        toast.error("This command file can't be used", {
          description: describeProblem(choice.problem),
          duration: 9000,
        });
        return;
      case "gone":
        toast.error(`/${choice.name} is gone`, {
          description: "Its file was deleted or renamed, so nothing was sent.",
          duration: 9000,
        });
    }
  }

  /** On an error, what was typed stays, to be sent again. */
  async function sendCommandFile(name: string, args: string) {
    const typed = textareaRef.current?.plainText;
    if (isPreparingRef.current || typed === undefined) {
      return;
    }
    isPreparingRef.current = true;
    const allowed = await trustCommandFile(name, args, askForTrust);
    if (allowed === "refused" || !allowed.ok) {
      isPreparingRef.current = false;
      if (allowed !== "refused" && textareaRef.current !== null) {
        showNotSent(name, allowed.message);
      }
      return;
    }
    const { command } = allowed;
    const agent = await latestRef.current.takeAgent({
      text: args,
      named: command.agent,
    });
    const runsNow = agent !== null && command.runsCommands && hasBash(agent);
    const rendered =
      agent === null || runsNow ? null : await command.render(null);
    isPreparingRef.current = false;
    // The user has left this screen, or didn't allow the agent.
    if (textareaRef.current === null || agent === null) {
      return;
    }
    if (rendered !== null && !rendered.ok) {
      showNotSent(name, rendered.message);
      return;
    }
    if (textareaRef.current.plainText === typed) {
      clearPrompt();
    }
    setHasSent(true);
    if (rendered === null) {
      void runCommandFile({ name, typed, agent, command });
    } else {
      latestRef.current.onSubmitPrompt(rendered.text, agent, typed);
    }
  }

  /** What was typed comes back if it isn't sent, before what is there now. */
  async function runCommandFile(run: CommandRun) {
    const notSent = await latestRef.current.onRunCommand(run);
    if (notSent === null || textareaRef.current === null) {
      return;
    }
    giveBack(run.typed);
    showNotSent(run.name, notSent.message, notSent.isStopped);
  }

  function giveBack(text: string) {
    const typedSince = textareaRef.current?.plainText;
    replacePrompt(
      typedSince === undefined || typedSince === ""
        ? text
        : `${text}\n${typedSince}`,
    );
  }

  function showNotSent(name: string, description: string, isStopped = false) {
    if (isStopped) {
      toast.info(`Stopped /${name}`, { description, duration: 9000 });
    } else {
      toast.error(`Could not send /${name}`, { description, duration: 9000 });
    }
  }

  useEffect(() => {
    if (opening !== null || busy) {
      return;
    }
    const unsent = takeUnsent?.() ?? null;
    if (unsent !== null) {
      giveBack(unsent);
    }
    const run = takeCommand?.() ?? null;
    if (run !== null) {
      void runCommandFile(run);
    }
    // After a text that came back, which it would go out with.
    if (isWaitingRef.current && !hasSentRef.current) {
      setIsWaiting(false);
      if (!hasFailed) {
        handleSubmit();
      }
    }
  });

  function handleFileMentionSelect(index: number) {
    insertMention(fileMentionMenu.insertOptionAtIndex(index));
  }

  /** Whether there was one to insert. */
  function insertMention(
    result: ReturnType<typeof fileMentionMenu.insertOptionAtIndex>,
  ): boolean {
    if (result === undefined) {
      return false;
    }
    replacePrompt(
      result.prompt,
      getCursorPosition(result.prompt, result.cursorOffset),
    );
    return true;
  }

  function replacePrompt(
    prompt: string,
    cursorPosition = getCursorPosition(prompt, prompt.length),
  ) {
    textareaRef.current?.replaceText(prompt);
    textareaRef.current?.setCursor(cursorPosition.row, cursorPosition.col);
    handlePromptChange(prompt);
  }

  // Only once, for a new prompt, and before the next key: later text is the
  // user's own.
  const didTakeRef = useRef(false);
  useLayoutEffect(() => {
    if (didTakeRef.current) {
      return;
    }
    didTakeRef.current = true;
    const typed = takeTypedAhead?.() ?? "";
    if (typed !== "") {
      replacePrompt(typed);
    }
  });

  function handlePromptChange(prompt: string) {
    // The user is still at it.
    setIsWaiting(false);
    commandMenu.updatePrompt(prompt);
    fileMentionMenu.updatePrompt(prompt);
    onPromptChange?.(prompt);
  }

  const promptBackground = theme.elevatedSurface;
  const modeColor = getModeColor(theme, agent.mode);
  const borderColor = busy ? theme.borderSubtle : modeColor;
  const modelConfig = getCodingModel(agent.modelId);
  return (
    <box width={width} position="relative" flexShrink={0} overflow="visible">
      {commandMenu.isOpen ? (
        <PromptCommandPopover
          commands={commandMenu.commands}
          activeIndex={commandMenu.activeIndex}
          onActiveIndexChange={commandMenu.setActiveIndex}
          onCommandSelect={handleCommandSelect}
          width={width}
        />
      ) : null}

      {fileMentionMenu.isOpen ? (
        <FileMentionPopover
          options={fileMentionMenu.options}
          activeIndex={fileMentionMenu.activeIndex}
          onActiveIndexChange={fileMentionMenu.setActiveIndex}
          onOptionSelect={handleFileMentionSelect}
          width={width}
        />
      ) : null}

      <box
        border={["left"]}
        borderColor={borderColor}
        backgroundColor={promptBackground}
        paddingX={1}
        paddingY={1}
        flexDirection="column"
        gap={1}
      >
        <textarea
          ref={textareaRef}
          id={busy ? BUSY_PROMPT_ID : "prompt"}
          onContentChange={() => {
            const prompt = textareaRef.current?.plainText;

            if (prompt === undefined) {
              return;
            }

            handlePromptChange(prompt);
          }}
          onSubmit={handleSubmit}
          placeholder={placeholder}
          // It grows with the text, and then scrolls. The chat stays in view.
          minHeight={2}
          maxHeight={Math.max(2, Math.floor(terminalHeight / 3))}
          focused={isFocused}
          keyBindings={[
            { name: promptKeys.send.name, action: "submit" },
            ...[promptKeys.newLine, promptKeys.newLineToo].map((key) => ({
              ...bindingOf(key),
              action: "newline" as const,
            })),
          ]}
          wrapMode="word"
          backgroundColor={promptBackground}
          focusedBackgroundColor={promptBackground}
          textColor={theme.text}
          focusedTextColor={theme.text}
          placeholderColor={theme.textMuted}
          cursorColor={theme.cursor}
          selectionBg={theme.selection}
        />

        <box
          paddingX={1}
          flexDirection="row"
          justifyContent="space-between"
          gap={1}
        >
          <text>
            <span fg={modeColor}>
              {agent.name ?? getModeConfig(agent.mode).label}
            </span>
            {agent.mark === null ? null : (
              <span fg={theme.warn}> ({agent.mark})</span>
            )}
            <span fg={theme.textMuted}> · </span>
            <span fg={theme.text}>{modelConfig.label}</span>
            <span fg={theme.textMuted}>
              {" "}
              {PROVIDER_LABELS[modelConfig.provider]}
            </span>
            {agent.modelNote === null ? null : (
              <span fg={theme.textMuted}> · {agent.modelNote}</span>
            )}
            {cliOptions.yolo ? (
              <span fg={theme.warn}> · yolo, never asks</span>
            ) : null}
            {sandbox.isOn ? null : <span fg={theme.warn}> · no sandbox</span>}
          </text>
          {opening === null && !isWaiting ? (
            status
          ) : (
            <text fg={theme.textMuted}>
              {opening ?? "sends after the reply"}
            </text>
          )}
        </box>
      </box>
    </box>
  );
}

function getCursorPosition(prompt: string, offset: number) {
  const textBeforeCursor = prompt.slice(0, offset);
  const currentLineStart = textBeforeCursor.lastIndexOf("\n") + 1;

  return {
    row: textBeforeCursor.split("\n").length - 1,
    col: textBeforeCursor.length - currentLineStart,
  };
}
