import type { CommandRun } from "./command-files";

/**
 * A command that the user started on the home screen and that runs others
 * first. They need a session, so the chat runs it once it is open. Kept in
 * memory: what the route carries is only data, and the user said yes to this.
 * The route has its ticket, so that it never runs in another chat than the one
 * it opened.
 */
export const pendingCommand = createPendingCommand();

function createPendingCommand() {
  let pending: { ticket: string; run: CommandRun } | null = null;
  return {
    /** Gives the ticket to take it with. The one before is dropped. */
    keep(run: CommandRun): string {
      const ticket = crypto.randomUUID();
      pending = { ticket, run };
      return ticket;
    },
    /** Gives it once, and only for its ticket. */
    take(ticket: string | undefined): CommandRun | null {
      if (pending === null || pending.ticket !== ticket) {
        return null;
      }
      const { run } = pending;
      pending = null;
      return run;
    },
  };
}
