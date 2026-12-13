import type { CheckpointNotice, UndoResult } from "newcode-ai/client";
import { createElement, useMemo, useState } from "react";
import { useDialog } from "../components/dialog";
import { toast } from "../components/toast";
import { UndoDialog } from "../components/undo-dialog";
import { getCheckpoints } from "../lib/checkpoints";
import { describeNotice, describeUndone } from "../lib/undo-summary";

/** `/undo`: puts back the files the agent changed in its last Turn. */
export function useUndo(sessionId: string) {
  const { openDialog, closeDialog } = useDialog();
  const [undoing, setUndoing] = useState(false);
  const checkpoints = useMemo(
    () => getCheckpoints(sessionId, showNotice),
    [sessionId],
  );

  async function undo(confirmed = false) {
    setUndoing(true);
    try {
      showResult(await checkpoints.undo({ confirmed }));
    } catch (error) {
      toast.error("Could not undo", {
        description: error instanceof Error ? error.message : String(error),
        duration: 9000,
      });
    } finally {
      setUndoing(false);
    }
  }

  function showResult(result: UndoResult) {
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
        openDialog({
          title: "Some files changed since",
          content: createElement(UndoDialog, {
            changed: result.changed,
            undoable: result.undoable,
            prompt: result.prompt,
            onConfirm: () => {
              closeDialog();
              void undo(true);
            },
          }),
        });
        return;
      case "undone": {
        const { title, description, isPartial } = describeUndone(result);
        const show = isPartial ? toast.warning : toast.success;
        show(title, { description, duration: 15_000 });
        return;
      }
    }
  }

  return { checkpoints, undoing, undo: () => undo() };
}

function showNotice(notice: CheckpointNotice) {
  const { title, description } = describeNotice(notice);
  toast.warning(title, { description, duration: 9000 });
}
