import { useRenderer } from "@opentui/react";
import { useCallback, useEffect, useState } from "react";
import { copyText } from "../lib/clipboard";
import { useTheme } from "../lib/theme";
import { type TuiLayerKeyHandler, useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog, getDialogColors } from "./dialog";

/** Stays while newcode waits for the browser. Closing it cancels the sign-in. */
export function SignInDialog({
  address,
  onAddress,
  onClose,
}: {
  /** The page to sign in on. */
  address: string;
  /** With the address the browser ended on; returns what is wrong with it. */
  onAddress: (address: string) => string | null;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { background } = getDialogColors(theme);
  const renderer = useRenderer();
  const [copied, setCopied] = useState("ctrl+y copies it");
  const { isFocused } = useTuiLayer({
    takesFocus: true,
    onKey: useCallback(
      ((key) => {
        if (!key.ctrl || key.name !== "y") {
          return false;
        }
        // It is on several lines here, which can't be selected as one.
        void copyText(renderer, address).then((isCopied) =>
          setCopied(
            isCopied ? "Copied." : "Your terminal doesn't let newcode copy it.",
          ),
        );
        return true;
      }) satisfies TuiLayerKeyHandler,
      [address, renderer],
    ),
  });
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => onClose, [onClose]);

  return (
    <Dialog title="Sign in" maxWidth={100}>
      <box flexDirection="column" gap={1}>
        <text wrapMode="word">
          Finish signing in in your browser. If none opened, open this address:
        </text>
        <text fg={theme.success} wrapMode="char">
          {address}
        </text>
        <text fg={theme.textMuted}>{copied}</text>
        <text fg={theme.textMuted} wrapMode="word">
          Is the browser on another computer? It ends on a page that it can't
          show. Paste the address of that page here:
        </text>
        <input
          placeholder="http://127.0.0.1…"
          focused={isFocused}
          // OpenTUI also types this event for a form's submit.
          onSubmit={(value: unknown) => {
            if (typeof value === "string" && value.trim() !== "") {
              setWrong(onAddress(value));
            }
          }}
          backgroundColor={background}
          focusedBackgroundColor={background}
          textColor={theme.text}
          focusedTextColor={theme.text}
          placeholderColor={theme.textMuted}
          cursorColor={theme.cursor}
        />
        {wrong === null ? null : (
          <text fg={theme.warn} wrapMode="word">
            {wrong}
          </text>
        )}
      </box>
    </Dialog>
  );
}
