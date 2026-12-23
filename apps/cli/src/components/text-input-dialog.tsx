import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog, getDialogColors } from "./dialog";

/** One line of text to type, such as a session's new name. */
export function TextInputDialog({
  title,
  placeholder,
  initialValue = "",
  hint,
  onSubmit,
}: {
  title: string;
  placeholder: string;
  initialValue?: string;
  hint: string;
  /** Called with the text trimmed; an empty one is ignored. */
  onSubmit: (value: string) => void;
}) {
  const theme = useTheme();
  const { background } = getDialogColors(theme);
  // Takes the keyboard from the prompt behind it.
  const { isFocused } = useTuiLayer({ takesFocus: true });

  return (
    <Dialog title={title} maxWidth={84}>
      <box flexDirection="column" gap={1}>
        <input
          value={initialValue}
          placeholder={placeholder}
          focused={isFocused}
          // OpenTUI also types this event for a form's submit.
          onSubmit={(value: unknown) => {
            if (typeof value === "string" && value.trim() !== "") {
              onSubmit(value.trim());
            }
          }}
          backgroundColor={background}
          focusedBackgroundColor={background}
          textColor={theme.text}
          focusedTextColor={theme.text}
          placeholderColor={theme.textMuted}
          cursorColor={theme.cursor}
        />
        <text fg={theme.textMuted} wrapMode="word">
          {hint}
        </text>
      </box>
    </Dialog>
  );
}
