import type { TextareaRenderable } from "@opentui/core";
import {
  availableCodingModels,
  type CodingModelId,
  getModeConfig,
  type Mode,
} from "newcode-ai";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { z } from "zod";
import { useFileMentionMenu } from "../hooks/use-file-mention-menu";
import { usePromptCommandMenu } from "../hooks/use-prompt-command-menu";
import { useTrustQuestion } from "../hooks/use-trust-question";
import { cliOptions } from "../lib/cli-options";
import {
  type CommandRun,
  describeProblem,
  hasBash,
  type NotSent,
  trustCommandFile,
} from "../lib/command-files";
import { getModeColor } from "../lib/mode-style";
import type {
  PromptCommandChoice,
  PromptCommandInvocation,
} from "../lib/prompt-commands";
import { sandbox } from "../lib/sandbox";
import { useTheme } from "../lib/theme";
import { type TuiLayerKeyHandler, useTuiLayer } from "../lib/tui-layer-manager";
import { FileMentionPopover } from "./file-mention-popover";
import { PromptCommandPopover } from "./prompt-command-popover";
import { toast } from "./toast";

const promptSchema = z.string().refine((prompt) => prompt.trim().length > 0);

type PromptTextAreaProps = {
  /** `typed` is what the user typed for it, if that was a command. */
  onSubmitPrompt?: (prompt: string, typed?: string) => void;
  /**
   * Runs a command that runs others first, and sends it. What comes back is
   * why it wasn't sent.
   */
  onRunCommand?: (run: CommandRun) => Promise<NotSent | null>;
  /** One that was started before this prompt was there. Asked for once. */
  takeCommand?: () => CommandRun | null;
  /** Enter with nothing typed. Does nothing unless this is given. */
  onSubmitEmpty?: () => void;
  onPromptChange?: (prompt: string) => void;
  onAcceptPlaceholder?: ((prompt: string) => void) | undefined;
  onCommand?: ((command: PromptCommandInvocation) => void) | undefined;
  clearOnSubmit?: boolean;
  disabled?: boolean;
  /** Takes text, but Enter does nothing yet: the chat isn't there. Says so. */
  opening?: boolean;
  /** What was typed before this prompt was there. Asked for once. */
  takeTypedAhead?: () => string;
  width?: number;
  placeholder?: string;
  mode?: Mode;
  modelId?: CodingModelId;
  /** Shown at the right of the mode and model line. */
  status?: ReactNode;
};

export function PromptTextArea({
  onSubmitPrompt,
  onRunCommand,
  takeCommand,
  onSubmitEmpty,
  onPromptChange,
  onAcceptPlaceholder,
  onCommand,
  clearOnSubmit = false,
  disabled = false,
  opening = false,
  takeTypedAhead,
  width = 82,
  placeholder = "Ask anything…",
  mode,
  modelId,
  status,
}: PromptTextAreaProps) {
  const theme = useTheme();
  const textareaRef = useRef<TextareaRenderable>(null);
  const commandMenu = usePromptCommandMenu();
  const fileMentionMenu = useFileMentionMenu();
  const askForTrust = useTrustQuestion();
  // For what goes on after a question, during which these can change.
  const latestRef = useRef({ mode, onSubmitPrompt, onRunCommand });
  latestRef.current = { mode, onSubmitPrompt, onRunCommand };

  const clearPrompt = useCallback(() => {
    commandMenu.clearPrompt();
    fileMentionMenu.clearPrompt();
    textareaRef.current?.clear();
  }, [commandMenu, fileMentionMenu]);

  // The menu hooks return fresh objects every render, so this handler is
  // rebuilt every render too; memoising it would buy nothing.
  const handleKey: TuiLayerKeyHandler = (key) => {
    if (disabled) {
      return false;
    }

    if (
      (key.name === "right" || key.name === "arrowright") &&
      commandMenu.prompt.trim().length === 0 &&
      placeholder.trim().length > 0 &&
      onAcceptPlaceholder
    ) {
      replacePrompt(placeholder);
      onAcceptPlaceholder(placeholder);
      return true;
    }

    if (
      fileMentionMenu.isOpen &&
      (key.name === "return" || key.name === "enter")
    ) {
      handleFileMentionSelect(fileMentionMenu.activeIndex);
      return true;
    }

    if (fileMentionMenu.handleKey(key)) {
      return true;
    }

    if (commandMenu.handleKey(key)) {
      return true;
    }

    if (key.ctrl && key.name === "c") {
      if (commandMenu.prompt.trim().length === 0) {
        return false;
      }

      clearPrompt();
      return true;
    }

    return false;
  };

  const { isFocused } = useTuiLayer({ onKey: handleKey, takesFocus: true });

  function handleSubmit() {
    if (disabled || opening) {
      return;
    }

    if (fileMentionMenu.isOpen) {
      handleFileMentionSelect(fileMentionMenu.activeIndex);
      return;
    }

    const parsedPrompt = promptSchema.safeParse(commandMenu.prompt);

    if (!parsedPrompt.success) {
      onSubmitEmpty?.();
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

  function submitText(text: string) {
    if (clearOnSubmit) {
      clearPrompt();
    }
    onSubmitPrompt?.(text);
  }

  async function submitUnlessCommand(text: string) {
    if (isRenderingRef.current) {
      return;
    }
    isRenderingRef.current = true;
    const choice = await commandMenu.chooseAgain(text);
    isRenderingRef.current = false;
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
    if (disabled || opening) {
      return;
    }

    const choice = commandMenu.chooseAtIndex(index);
    if (choice !== null) {
      runCommand(choice);
    }
  }

  // A second Enter can come while the files are read, or the user is asked.
  const isRenderingRef = useRef(false);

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
    if (isRenderingRef.current || typed === undefined) {
      return;
    }
    isRenderingRef.current = true;
    const allowed = await trustCommandFile(name, args, askForTrust);
    const { mode, onRunCommand } = latestRef.current;
    const runsNow =
      onRunCommand !== undefined &&
      allowed !== "refused" &&
      allowed.ok &&
      allowed.command.runsCommands &&
      mode !== undefined &&
      hasBash(mode);
    const rendered =
      allowed === "refused" || !allowed.ok || runsNow
        ? allowed
        : await allowed.command.render(null);
    isRenderingRef.current = false;
    // The user has left this screen.
    if (textareaRef.current === null || rendered === "refused") {
      return;
    }
    if (!rendered.ok) {
      showNotSent(name, rendered.message);
      return;
    }
    if (textareaRef.current.plainText === typed) {
      clearPrompt();
    }
    if ("command" in rendered) {
      void runCommandFile({ name, typed, command: rendered.command });
    } else {
      latestRef.current.onSubmitPrompt?.(rendered.text, typed);
    }
  }

  /** What was typed comes back if it isn't sent, before what is there now. */
  async function runCommandFile(run: CommandRun) {
    const notSent = (await latestRef.current.onRunCommand?.(run)) ?? null;
    const textarea = textareaRef.current;
    if (notSent === null || textarea === null) {
      return;
    }
    replacePrompt(
      [run.typed, textarea.plainText].filter((text) => text !== "").join("\n"),
    );
    showNotSent(run.name, notSent.message, notSent.isStopped);
  }

  function showNotSent(name: string, description: string, isStopped = false) {
    if (isStopped) {
      toast.info(`Stopped /${name}`, { description, duration: 9000 });
    } else {
      toast.error(`Could not send /${name}`, { description, duration: 9000 });
    }
  }

  useEffect(() => {
    if (opening || disabled) {
      return;
    }
    const run = takeCommand?.() ?? null;
    if (run !== null) {
      void runCommandFile(run);
    }
  });

  function handleFileMentionSelect(index: number) {
    if (disabled) {
      return;
    }

    const result = fileMentionMenu.insertOptionAtIndex(index);

    if (result !== undefined) {
      const cursorPosition = getCursorPosition(
        result.prompt,
        result.cursorOffset,
      );

      replacePrompt(result.prompt, cursorPosition);
    }
  }

  function replacePrompt(
    prompt: string,
    cursorPosition = getCursorPosition(prompt, prompt.length),
  ) {
    textareaRef.current?.replaceText(prompt);
    textareaRef.current?.setCursor(cursorPosition.row, cursorPosition.col);
    commandMenu.updatePrompt(prompt);
    fileMentionMenu.updatePrompt(prompt);
    onPromptChange?.(prompt);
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
    commandMenu.updatePrompt(prompt);
    fileMentionMenu.updatePrompt(prompt);
    onPromptChange?.(prompt);
  }

  const promptBackground = theme.elevatedSurface;
  const modeColor = mode ? getModeColor(theme, mode) : theme.accent;
  const borderColor = disabled ? theme.borderSubtle : modeColor;
  const modeLabel = mode ? getModeConfig(mode).label : undefined;
  const modelConfig = modelId
    ? availableCodingModels.find((model) => model.id === modelId)
    : undefined;
  const promptHeight = modeLabel || modelConfig ? 6 : 4;
  return (
    <box width={width} position="relative" flexShrink={0} overflow="visible">
      {commandMenu.isOpen ? (
        <PromptCommandPopover
          commands={commandMenu.commands}
          activeIndex={commandMenu.activeIndex}
          onActiveIndexChange={commandMenu.setActiveIndex}
          onCommandSelect={handleCommandSelect}
          width={width}
          bottom={promptHeight}
        />
      ) : null}

      {fileMentionMenu.isOpen ? (
        <FileMentionPopover
          options={fileMentionMenu.options}
          activeIndex={fileMentionMenu.activeIndex}
          onActiveIndexChange={fileMentionMenu.setActiveIndex}
          onOptionSelect={handleFileMentionSelect}
          width={width}
          bottom={promptHeight}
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
          onKeyDown={(key) => {
            if (
              fileMentionMenu.isOpen &&
              (key.name === "return" || key.name === "enter")
            ) {
              key.preventDefault();
              key.stopPropagation();
              handleFileMentionSelect(fileMentionMenu.activeIndex);
            }
          }}
          onContentChange={() => {
            const prompt = textareaRef.current?.plainText;

            if (prompt === undefined) {
              return;
            }

            handlePromptChange(prompt);
          }}
          onSubmit={handleSubmit}
          placeholder={placeholder}
          height={2}
          focused={isFocused && !disabled}
          keyBindings={[
            { name: "return", action: "submit" },
            { name: "return", shift: true, action: "newline" },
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

        {modeLabel || modelConfig ? (
          <box
            paddingX={1}
            flexDirection="row"
            justifyContent="space-between"
            gap={1}
          >
            <text>
              {modeLabel ? <span fg={modeColor}>{modeLabel}</span> : null}
              {modeLabel && modelConfig ? (
                <span fg={theme.textMuted}> · </span>
              ) : null}
              {modelConfig ? (
                <span fg={theme.text}>{modelConfig.label}</span>
              ) : null}
              {modelConfig ? (
                <span fg={theme.textMuted}>
                  {" "}
                  {formatProvider(modelConfig.provider)}
                </span>
              ) : null}
              {cliOptions.yolo ? (
                <span fg={theme.warn}> · yolo, never asks</span>
              ) : null}
              {sandbox.isOn ? null : <span fg={theme.warn}> · no sandbox</span>}
            </text>
            {opening ? <text fg={theme.textMuted}>opening…</text> : status}
          </box>
        ) : null}
      </box>
    </box>
  );
}

function formatProvider(provider: string) {
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

function getCursorPosition(prompt: string, offset: number) {
  const textBeforeCursor = prompt.slice(0, offset);
  const currentLineStart = textBeforeCursor.lastIndexOf("\n") + 1;

  return {
    row: textBeforeCursor.split("\n").length - 1,
    col: textBeforeCursor.length - currentLineStart,
  };
}
