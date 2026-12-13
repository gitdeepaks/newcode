import type { CheckpointNotice, UndoResult } from "newcode-ai/client";

/** Files and commits named in one list, so the message stays readable. */
const MAX_NAMED = 5;

export const FILES_ONLY =
  "Undo restores files only: commits, installs and migrations the agent ran are not undone.";

type Undone = Extract<UndoResult, { outcome: "undone" }>;

/** What an undo did, and what it left. */
export function describeUndone(result: Undone): {
  title: string;
  description: string;
  /** True when some of the Turn's changes are still there. */
  isPartial: boolean;
} {
  const count = result.restored.length + result.deleted.length;
  const changes = `${count} file ${count === 1 ? "change" : "changes"}`;
  const lines = [
    listed("Put back", result.restored),
    listed("Deleted", result.deleted),
    listed("Left alone, changed since", result.kept),
    listed("Could not be put back", result.failed),
    listed("Not covered by undo", result.uncovered),
    result.incomplete
      ? "Some changes may be missing here: not all of this turn was recorded."
      : null,
    listed("Commits that are still there", result.commits),
    FILES_ONLY,
  ];
  return {
    title:
      count === 0
        ? `Nothing to put back${fromTurn(result.prompt)}`
        : `Undid ${changes}${fromTurn(result.prompt)}`,
    description: lines.filter((line) => line !== null).join("\n"),
    isPartial:
      result.incomplete ||
      result.kept.length + result.failed.length + result.uncovered.length > 0,
  };
}

export function listed(label: string, names: readonly string[]): string | null {
  if (names.length === 0) {
    return null;
  }
  const more = names.length - MAX_NAMED;
  return `${label}: ${names.slice(0, MAX_NAMED).join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}

export function fromTurn(prompt: string): string {
  const short = prompt.length > 40 ? `${prompt.slice(0, 39).trim()}…` : prompt;
  return short === "" ? "" : ` from "${short}"`;
}

export function describeNotice(notice: CheckpointNotice): {
  title: string;
  description: string;
} {
  switch (notice) {
    case "no-git":
      return {
        title: "/undo is off",
        description: "It needs git, which isn't installed.",
      };
    case "named-files-only":
      return {
        title: "/undo covers less here",
        description:
          "This folder is too big to record. Only files the agent changes with its file tools can be undone, not what its bash commands change.",
      };
    case "snapshot-failed":
      return {
        title: "/undo may miss changes",
        description:
          "The files couldn't be recorded. The agent carries on, but this turn may not be fully undoable.",
      };
  }
}
