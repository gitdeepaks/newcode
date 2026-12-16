import type {
  CheckpointNotice,
  RedoResult,
  TurnSummary,
  UndoResult,
} from "newcode-ai/client";
import { createElement, useCallback, useMemo, useState } from "react";
import { useDialog } from "../components/dialog";
import { DiffDialog } from "../components/diff-dialog";
import { toast } from "../components/toast";
import { UndoDialog } from "../components/undo-dialog";
import { getCheckpoints } from "../lib/checkpoints";
import {
  describeNotice,
  describeRedone,
  describeUndone,
} from "../lib/undo-summary";

/**
 * `/undo`, `/redo`, "revert to here" and `/diff`: the files the agent changed,
 * Turn by Turn.
 */
export function useUndo(sessionId: string) {
  const { openDialog, closeDialog } = useDialog();
  const [undoing, setUndoing] = useState(false);
  const [turns, setTurns] = useState<readonly TurnSummary[]>([]);
  const checkpoints = useMemo(
    () => getCheckpoints(sessionId, showNotice),
    [sessionId],
  );

  /** Reads which Turns changed files, and which are undone. */
  const refreshTurns = useCallback(async () => {
    try {
      setTurns(await checkpoints.listTurns());
    } catch {
      // Only the marks under the messages depend on it.
    }
  }, [checkpoints]);

  async function busy(failure: string, work: () => Promise<void>) {
    setUndoing(true);
    try {
      await work();
    } catch (error) {
      toast.error(failure, {
        description: error instanceof Error ? error.message : String(error),
        duration: 9000,
      });
    } finally {
      setUndoing(false);
      void refreshTurns();
    }
  }

  /** Without `messageIds`, the latest Turn; with them, the Turns they began. */
  function undo(messageIds?: readonly string[], confirmed = false) {
    return busy("Could not undo", async () => {
      const result = await checkpoints.undo({
        confirmed,
        ...(messageIds === undefined ? {} : { messageIds }),
      });
      showUndone(result, () => void undo(messageIds, true));
    });
  }

  function redo(confirmed = false) {
    return busy("Could not redo", async () => {
      showRedone(await checkpoints.redo({ confirmed }), () => void redo(true));
    });
  }

  async function showDiff(messageId?: string) {
    try {
      const diff = await checkpoints.diff(
        messageId === undefined ? {} : { messageId },
      );
      if (diff === null) {
        toast.info("No changes to show", {
          description: "The agent changed no files here that are recorded.",
        });
        return;
      }
      openDialog({
        title: "Changes",
        content: createElement(DiffDialog, { diff }),
      });
    } catch (error) {
      toast.error("Could not show the changes", {
        description: error instanceof Error ? error.message : String(error),
        duration: 9000,
      });
    }
  }

  function askFirst(
    action: "undo" | "redo",
    result: Extract<UndoResult, { outcome: "changed-since" }>,
    onConfirm: () => void,
  ) {
    openDialog({
      title: "Some files changed since",
      content: createElement(UndoDialog, {
        action,
        changed: result.changed,
        undoable: result.undoable,
        prompt: result.prompt,
        turns: result.turns,
        onConfirm: () => {
          closeDialog();
          onConfirm();
        },
      }),
    });
  }

  function showUndone(result: UndoResult, confirm: () => void) {
    switch (result.outcome) {
      case "no-git":
        showNotice("no-git");
        return;
      case "nothing-to-undo":
        toast.info("Nothing to undo", {
          description:
            "The agent changed no files here in the last seven days that aren't undone already.",
        });
        return;
      case "changed-since":
        askFirst("undo", result, confirm);
        return;
      case "undone": {
        const { title, description, isPartial } = describeUndone(result);
        const show = isPartial ? toast.warning : toast.success;
        show(title, { description, duration: 15_000 });
        return;
      }
    }
  }

  function showRedone(result: RedoResult, confirm: () => void) {
    switch (result.outcome) {
      case "no-git":
        showNotice("no-git");
        return;
      case "nothing-to-redo":
        toast.info("Nothing to redo", {
          description:
            "/redo takes back an undo until you send the next message.",
        });
        return;
      case "changed-since":
        askFirst("redo", result, confirm);
        return;
      case "redone": {
        const { title, description, isPartial } = describeRedone(result);
        const show = isPartial ? toast.warning : toast.success;
        show(title, { description, duration: 15_000 });
        return;
      }
    }
  }

  return {
    checkpoints,
    undoing,
    turns,
    refreshTurns,
    undo: () => undo(),
    revert: (messageIds: readonly string[]) => undo(messageIds),
    redo: () => redo(),
    showDiff,
  };
}

function showNotice(notice: CheckpointNotice) {
  const { title, description } = describeNotice(notice);
  toast.warning(title, { description, duration: 9000 });
}
