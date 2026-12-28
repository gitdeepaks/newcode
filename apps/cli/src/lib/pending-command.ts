import type { CommandRun } from "./command-files";

/**
 * A command that the user started on the home screen and that runs others
 * first. They need a session, so the chat runs it once it is open. Kept in
 * memory: what the route carries is only data, and this was allowed by the
 * user.
 */
export const pendingCommand = createPendingCommand();

function createPendingCommand() {
  let pending: CommandRun | null = null;
  return {
    keep(run: CommandRun | null) {
      pending = run;
    },
    /** Gives it once. */
    take(): CommandRun | null {
      const taken = pending;
      pending = null;
      return taken;
    },
  };
}
