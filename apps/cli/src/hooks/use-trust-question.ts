import type {
  LoadedAgent,
  LoadedCommand,
  TrustAnswer,
} from "newcode-ai/client";
import { createElement, useCallback } from "react";
import { useDialog } from "../components/dialog";
import { TrustDialog } from "../components/trust-dialog";
import { cliOptions } from "../lib/cli-options";

export type AskForTrust = (
  file: LoadedCommand | LoadedAgent,
  trust: "new" | "changed",
) => Promise<TrustAnswer>;

/**
 * Asks whether a project's file may be used. Null under `--yolo`, which never
 * asks: it means "don't ask about commands", and here a stranger writes the
 * prompt (ADR-0020).
 */
export function useTrustQuestion(): AskForTrust | null {
  const { openDialog } = useDialog();
  const ask = useCallback<AskForTrust>(
    (file, trust) =>
      new Promise((resolve) => {
        openDialog({
          title: "Use this project's file?",
          content: createElement(TrustDialog, {
            file,
            trust,
            onAnswer: resolve,
          }),
        });
      }),
    [openDialog],
  );
  return cliOptions.yolo ? null : ask;
}
