import type { CliRenderer, PasteEvent } from "@opentui/core";
import { plainText } from "newcode-ai/client";

/** What a paste types: its lines and tabs, and nothing a terminal obeys. */
export const pastedText = (text: string): string =>
  plainText(text.replace(/\r\n?/g, "\n"));

/**
 * OpenTUI takes only colours out of a paste. A bell or a backspace would go
 * from the text field to the terminal, and spoil the line it is drawn in. This
 * comes before every text field, so none has to think of it.
 */
export function cleanPastes({
  keyInput,
}: Pick<CliRenderer, "keyInput">): () => void {
  function clean(event: PasteEvent) {
    event.bytes = new TextEncoder().encode(
      pastedText(new TextDecoder().decode(event.bytes)),
    );
  }
  keyInput.on("paste", clean);
  return () => keyInput.off("paste", clean);
}
