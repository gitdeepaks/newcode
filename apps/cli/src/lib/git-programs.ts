import type { ProgramSetting } from "newcode-ai/client";
import { configService } from "./config";
import { type PermissionScope, saveAnswer, workspace } from "./permissions";

/**
 * Programs in the project's git settings that the user said yes to. Like the
 * rules in `permissions.ts`, for a Session or for the project.
 */
const sessionPrograms = new Map<string, readonly ProgramSetting[]>();

/** What couldn't be saved holds until the CLI is closed. */
let unsaved: readonly ProgramSetting[] = [];
let unsavedRemovals: readonly ProgramSetting[] = [];

export function programsFor(
  scope: PermissionScope,
  sessionId: string | null,
): readonly ProgramSetting[] {
  return scope === "project"
    ? [
        ...without(configService.getTrustedPrograms(workspace), [
          ...unsavedRemovals,
          ...unsaved,
        ]),
        ...unsaved,
      ]
    : sessionId === null
      ? []
      : (sessionPrograms.get(sessionId) ?? []);
}

export function trustedPrograms(sessionId: string): ProgramSetting[] {
  return [
    ...programsFor("project", sessionId),
    ...programsFor("session", sessionId),
  ];
}

export function trustPrograms(
  scope: PermissionScope,
  sessionId: string,
  added: readonly ProgramSetting[],
) {
  const programs = [...without(programsFor(scope, sessionId), added), ...added];
  if (scope === "session") {
    sessionPrograms.set(sessionId, programs);
  } else if (!saveProjectPrograms(programs)) {
    unsaved = [...without(unsaved, added), ...added];
    unsavedRemovals = without(unsavedRemovals, added);
  }
}

/** Makes newcode ask again. */
export function forgetProgram(
  scope: PermissionScope,
  sessionId: string | null,
  removed: ProgramSetting,
) {
  const programs = without(programsFor(scope, sessionId), [removed]);
  if (scope === "session") {
    if (sessionId !== null) {
      sessionPrograms.set(sessionId, programs);
    }
  } else if (!saveProjectPrograms(programs)) {
    unsaved = without(unsaved, [removed]);
    unsavedRemovals = [...unsavedRemovals, removed];
  }
}

function saveProjectPrograms(programs: readonly ProgramSetting[]): boolean {
  const isSaved = saveAnswer(() =>
    configService.setTrustedPrograms(workspace, programs),
  );
  if (isSaved) {
    unsaved = [];
    unsavedRemovals = [];
  }
  return isSaved;
}

const without = (
  programs: readonly ProgramSetting[],
  others: readonly ProgramSetting[],
) =>
  programs.filter(
    ({ digest }) => !others.some((other) => other.digest === digest),
  );
