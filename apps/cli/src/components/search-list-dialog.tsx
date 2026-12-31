import type {
  InputRenderable,
  KeyEvent,
  ScrollBoxRenderable,
} from "@opentui/core";
import {
  Fragment,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useLatestState } from "../hooks/use-latest-state";
import { useTheme } from "../lib/theme";
import { type TuiLayerKeyHandler, useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog, getDialogColors } from "./dialog";

/** What a long folder and time leave of the title in a narrow window. */
const MIN_TITLE_WIDTH = 16;

export type SearchListDialogOption<TId extends string = string> = {
  id: TId;
  label: string;
  description?: string;
  metadata?: string;
  group?: string;
};

type SearchListDialogProps<TId extends string = string> = {
  title: string;
  options: readonly SearchListDialogOption<TId>[];
  maxWidth?: number | `${number}%` | "auto";
  height?: number;
  rowLayout?: "columns" | "title-metadata";
  groupColor?: string;
  footer?: ReactNode;
  activeOptionId?: TId;
  initialActiveIndex?: number;
  placeholder?: string;
  emptyMessage?: string;
  onActiveOptionChange?: (option: SearchListDialogOption<TId>) => void;
  onOptionSelect?: (option: SearchListDialogOption<TId>) => void;
  /** Enter with nothing to pick, such as to load a list that didn't come. */
  onEnterWhenEmpty?: () => void;
  /** Another key pressed on the active option. True if it was handled. */
  onOptionKey?: (key: KeyEvent, option: SearchListDialogOption<TId>) => boolean;
};

export function SearchListDialog<TId extends string = string>({
  title,
  options,
  maxWidth,
  height = 14,
  rowLayout = "columns",
  groupColor,
  footer,
  activeOptionId,
  initialActiveIndex = 0,
  placeholder = "Search",
  emptyMessage = "No options found",
  onActiveOptionChange,
  onOptionSelect,
  onEnterWhenEmpty,
  onOptionKey,
}: SearchListDialogProps<TId>) {
  const theme = useTheme();
  const inputRef = useRef<InputRenderable>(null);
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);
  const queryRef = useRef("");
  const optionsRef = useRef(options);
  const visibleOptionsRef =
    useRef<readonly SearchListDialogOption<TId>[]>(options);
  const [, rerender] = useState(0);
  const [activeIndex, setActiveIndex, activeIndexRef] =
    useLatestState(initialActiveIndex);

  if (optionsRef.current !== options) {
    optionsRef.current = options;
    visibleOptionsRef.current = filterOptions(options, queryRef.current);
  }

  const updateSearch = () => {
    const query = inputRef.current?.value ?? "";
    // The field also reports keys that change nothing, like a delete at its
    // end. Those must not move the highlight.
    if (query === queryRef.current) {
      return;
    }

    queryRef.current = query;
    visibleOptionsRef.current = filterOptions(options, query);
    setActiveIndex(0);
    rerender((version) => version + 1);
  };

  const visibleOptions = visibleOptionsRef.current;
  const activeOptionIndex = Math.min(activeIndex, visibleOptions.length - 1);
  const dialogColors = getDialogColors(theme);

  useLayoutEffect(() => {
    const option = visibleOptions[activeOptionIndex];

    if (!option) {
      return;
    }

    scrollboxRef.current?.scrollChildIntoView(getOptionRowId(option.id));
    onActiveOptionChange?.(option);
  }, [activeOptionIndex, onActiveOptionChange, visibleOptions]);

  const handleKey: TuiLayerKeyHandler = (key) => {
    // The field reports a change later than the next key can come.
    updateSearch();
    const visibleOptions = visibleOptionsRef.current;
    const index = Math.min(activeIndexRef.current, visibleOptions.length - 1);
    const option = visibleOptions[index];
    const isEnter = key.name === "return" || key.name === "enter";
    if (option === undefined) {
      if (isEnter) {
        onEnterWhenEmpty?.();
      }
      return isEnter;
    }

    if (key.name === "up") {
      setActiveIndex(index === 0 ? visibleOptions.length - 1 : index - 1);
      return true;
    }

    if (key.name === "down") {
      setActiveIndex((index + 1) % visibleOptions.length);
      return true;
    }

    if (isEnter) {
      onOptionSelect?.(option);
      return true;
    }

    return onOptionKey?.(key, option) === true;
  };

  const { isFocused } = useTuiLayer({
    takesFocus: true,
    onKey: (key) => {
      const handled = handleKey(key) === true;
      if (handled) {
        // Or the search field acts on it too: ctrl+d deletes there as well.
        key.preventDefault();
      }
      return handled;
    },
  });

  return (
    <Dialog title={title} maxWidth={maxWidth}>
      <box flexDirection="column" gap={1}>
        <input
          ref={inputRef}
          onInput={updateSearch}
          placeholder={placeholder}
          focused={isFocused}
          backgroundColor={dialogColors.background}
          focusedBackgroundColor={dialogColors.background}
          textColor={theme.text}
          focusedTextColor={theme.text}
          placeholderColor={theme.textMuted}
          cursorColor={theme.cursor}
        />

        <scrollbox
          ref={scrollboxRef}
          height={height}
          scrollY
          scrollX={false}
          viewportCulling
          style={{
            rootOptions: { backgroundColor: dialogColors.background },
            wrapperOptions: { backgroundColor: dialogColors.background },
            viewportOptions: { backgroundColor: dialogColors.background },
            contentOptions: { backgroundColor: dialogColors.background },
            verticalScrollbarOptions: {
              showArrows: false,
              trackOptions: {
                foregroundColor: theme.border,
                backgroundColor: dialogColors.background,
              },
            },
          }}
        >
          {visibleOptions.length === 0 ? (
            <box paddingX={1}>
              <text wrapMode="word">
                <span fg={theme.textMuted}>{emptyMessage}</span>
              </text>
            </box>
          ) : (
            visibleOptions.map((option, index) => {
              const active = index === activeOptionIndex;
              const selected = option.id === activeOptionId;
              const textColor = active
                ? dialogColors.activeOptionText
                : theme.text;
              const descriptionColor = active
                ? dialogColors.activeOptionText
                : theme.textMuted;
              const previousOption = visibleOptions[index - 1];
              const showGroup =
                option.group && option.group !== previousOption?.group;

              return (
                <Fragment key={option.id}>
                  {showGroup ? (
                    <box paddingX={1} paddingTop={index === 0 ? 0 : 1}>
                      <text>
                        <strong>
                          <span fg={groupColor ?? theme.accent}>
                            {option.group}
                          </span>
                        </strong>
                      </text>
                    </box>
                  ) : null}
                  <box
                    id={getOptionRowId(option.id)}
                    flexDirection="row"
                    backgroundColor={
                      active
                        ? dialogColors.activeOptionBackground
                        : dialogColors.background
                    }
                    paddingX={1}
                    onMouseMove={() => {
                      if (!active) {
                        setActiveIndex(index);
                      }
                    }}
                    onMouseDown={() => onOptionSelect?.(option)}
                  >
                    {rowLayout === "title-metadata" ? (
                      <>
                        <box
                          flexGrow={1}
                          flexShrink={1}
                          flexBasis={0}
                          minWidth={MIN_TITLE_WIDTH}
                        >
                          <text wrapMode="none">
                            <span fg={textColor}>
                              {selected
                                ? `• ${option.label}`
                                : `  ${option.label}`}
                            </span>
                          </text>
                        </box>
                        {/* Cut in the middle: a folder's start and the time stay. */}
                        {option.metadata ? (
                          <box flexShrink={1} marginLeft={1}>
                            <text wrapMode="none" truncate>
                              <span fg={descriptionColor}>
                                {option.metadata}
                              </span>
                            </text>
                          </box>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <box minWidth={16} flexShrink={0} marginRight={2}>
                          <text wrapMode="none">
                            <span fg={textColor}>
                              {selected
                                ? `• ${option.label}`
                                : `  ${option.label}`}
                            </span>
                          </text>
                        </box>
                        <box
                          flexGrow={1}
                          flexShrink={1}
                          flexBasis={0}
                          overflow="hidden"
                        >
                          <text wrapMode="none">
                            {option.description ? (
                              <span fg={descriptionColor}>
                                {option.description}
                              </span>
                            ) : null}
                          </text>
                        </box>
                        {option.metadata ? (
                          <box flexShrink={0} marginLeft={1}>
                            <text wrapMode="none">
                              <span fg={descriptionColor}>
                                {option.metadata}
                              </span>
                            </text>
                          </box>
                        ) : null}
                      </>
                    )}
                  </box>
                </Fragment>
              );
            })
          )}
        </scrollbox>
        {footer ? <box paddingX={1}>{footer}</box> : null}
      </box>
    </Dialog>
  );
}

function getOptionRowId(id: string) {
  return `search-list-option-${id}`;
}

function filterOptions<TId extends string>(
  options: readonly SearchListDialogOption<TId>[],
  query: string,
) {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return options;
  }

  return options.filter((option) => {
    const label = option.label.toLowerCase();
    const description = option.description?.toLowerCase() ?? "";
    const metadata = option.metadata?.toLowerCase() ?? "";

    return (
      label.includes(normalizedQuery) ||
      description.includes(normalizedQuery) ||
      metadata.includes(normalizedQuery)
    );
  });
}
