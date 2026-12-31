import type { ScrollBoxRenderable } from "@opentui/core";
import { useLayoutEffect, useRef } from "react";
import type { PromptMenuItem } from "../lib/prompt-commands";
import { useTheme } from "../lib/theme";

type PromptCommandPopoverProps = {
  commands: readonly PromptMenuItem[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onCommandSelect: (index: number) => void;
  width: number;
};

const visibleCommandCount = 10;

function getCommandRowId(index: number) {
  return `prompt-command-${index}`;
}

export function PromptCommandPopover({
  commands,
  activeIndex,
  onActiveIndexChange,
  onCommandSelect,
  width,
}: PromptCommandPopoverProps) {
  const theme = useTheme();
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);

  useLayoutEffect(() => {
    if (commands.length === 0 || activeIndex >= commands.length) {
      return;
    }

    scrollboxRef.current?.scrollChildIntoView(getCommandRowId(activeIndex));
  }, [activeIndex, commands.length]);

  if (commands.length === 0) {
    return null;
  }

  const scrollboxWidth = Math.max(1, width - 2);
  const longestName = Math.max(...commands.map(({ name }) => name.length));
  const commandColumnWidth = Math.min(
    Math.max(22, longestName + 2),
    Math.max(10, scrollboxWidth - 24),
  );
  const visibleHeight = Math.min(visibleCommandCount, commands.length);
  const popoverBackground = theme.elevatedSurface;
  const activeBackground = theme.selectedBackground;
  const activeText = theme.inverseText;

  return (
    <box
      position="absolute"
      left={0}
      // Its foot is on the top of the prompt, however high that is.
      bottom="100%"
      zIndex={10}
      width={width}
      flexDirection="column"
      backgroundColor={popoverBackground}
      border={["left", "right"]}
      borderColor={theme.border}
      paddingY={1}
    >
      <scrollbox
        ref={scrollboxRef}
        width={scrollboxWidth}
        height={visibleHeight}
        scrollY
        scrollX={false}
        viewportCulling
        style={{
          rootOptions: { backgroundColor: popoverBackground },
          wrapperOptions: { backgroundColor: popoverBackground },
          viewportOptions: { backgroundColor: popoverBackground },
          contentOptions: { backgroundColor: popoverBackground },
          verticalScrollbarOptions: {
            showArrows: false,
            trackOptions: {
              foregroundColor: theme.border,
              backgroundColor: popoverBackground,
            },
          },
        }}
      >
        {commands.map((command, index) => {
          const active = index === activeIndex;
          const textColor = active ? activeText : theme.text;
          const descriptionColor = active
            ? activeText
            : command.kind === "problem"
              ? theme.warn
              : theme.textMuted;

          return (
            <box
              key={`${command.kind} ${command.name}`}
              id={getCommandRowId(index)}
              flexDirection="row"
              height={1}
              overflow="hidden"
              backgroundColor={active ? activeBackground : popoverBackground}
              onMouseMove={() => {
                if (!active) {
                  onActiveIndexChange(index);
                }
              }}
              onMouseDown={() => onCommandSelect(index)}
              paddingX={1}
            >
              <box width={commandColumnWidth} flexShrink={0} overflow="hidden">
                <text wrapMode="none">
                  <span fg={textColor}>{command.name}</span>
                </text>
              </box>
              <text wrapMode="none">
                <span fg={descriptionColor}>{command.description}</span>
              </text>
            </box>
          );
        })}
      </scrollbox>
    </box>
  );
}
